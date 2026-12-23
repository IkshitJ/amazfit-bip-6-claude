// Bluetooth helper for macOS: lets the watch talk to the bridge without the
// phone. It only passes messages between the two; server.py does the rest.
//
// The watch must be paired (macOS then encrypts the link, and refuses anything
// unencrypted). Then both sides prove they know the bridge's token without ever
// sending it, so a device pretending to be this one learns nothing.
import AppKit
import CoreBluetooth
import CryptoKit

let SERVICE = CBUUID(string: "c1a0de01-3a4e-4f5b-9c2d-6e1f80a9d3c4")
let TO_MAC = CBUUID(string: "c1a0de02-3a4e-4f5b-9c2d-6e1f80a9d3c4")
let TO_WATCH = CBUUID(string: "c1a0de03-3a4e-4f5b-9c2d-6e1f80a9d3c4")
let CONFIG = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude/watch-bridge/config.json")

func log(_ text: String) {
    print("\(ISO8601DateFormatter().string(from: Date())) \(text)")
    fflush(stdout)
}

/// Port and token of the bridge, read each time so a change needs no restart.
func bridge() -> (port: Int, token: String)? {
    guard let data = try? Data(contentsOf: CONFIG),
          let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let port = config["port"] as? Int, let token = config["token"] as? String, !token.isEmpty else { return nil }
    return (port, token)
}

func proof(_ who: String, _ challenge: String, _ token: String) -> String {
    SHA256.hash(data: Data("\(who):\(challenge):\(token)".utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
}

final class Helper: NSObject, NSApplicationDelegate, CBPeripheralManagerDelegate {
    var manager: CBPeripheralManager!
    var joiners: [UUID: Joiner] = [:]
    var trusted: Set<UUID> = []                    // watches that proved they know the token on this connection
    var challenges: [UUID: String] = [:]
    var queue: [(frame: Data, to: CBCentral)] = []
    let toWatch = CBMutableCharacteristic(type: TO_WATCH, properties: [.notify, .notifyEncryptionRequired],
                                          value: nil, permissions: .readEncryptionRequired)
    // Straight to this computer, never through a proxy.
    let web: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.connectionProxyDictionary = [:]
        c.timeoutIntervalForRequest = 90
        return URLSession(configuration: c, delegate: nil, delegateQueue: .main)
    }()

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.activate(ignoringOtherApps: true)
        manager = CBPeripheralManager(delegate: self, queue: nil)
    }

    func peripheralManagerDidUpdateState(_ p: CBPeripheralManager) {
        joiners = [:]; trusted = []; queue = []
        guard p.state == .poweredOn else { return log("Bluetooth not available (state \(p.state.rawValue))") }
        let service = CBMutableService(type: SERVICE, primary: true)
        service.characteristics = [
            CBMutableCharacteristic(type: TO_MAC, properties: .write, value: nil, permissions: .writeEncryptionRequired),
            toWatch,
        ]
        p.removeAllServices()
        p.add(service)
    }

    func peripheralManager(_ p: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        if let error = error { return log("Could not add the service: \(error.localizedDescription)") }
        // At most 8 letters: a longer name does not fit in the broadcast next to the
        // service id, and the watch then does not report this Mac at all.
        p.startAdvertising([CBAdvertisementDataLocalNameKey: "Claude", CBAdvertisementDataServiceUUIDsKey: [SERVICE]])
        log("Ready for the watch")
    }

    func peripheralManager(_ p: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom c: CBCharacteristic) {
        forget(central.identifier)
    }

    func peripheralManager(_ p: CBPeripheralManager, central: CBCentral, didSubscribeTo c: CBCharacteristic) {
        forget(central.identifier)                 // a new connection starts untrusted
    }

    func forget(_ id: UUID) {
        joiners[id] = nil
        trusted.remove(id)
        challenges[id] = nil
        queue.removeAll { $0.to.identifier == id }
    }

    func peripheralManager(_ p: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        // A long write may arrive in parts.
        let frame = requests.sorted { $0.offset < $1.offset }.reduce(into: Data()) { $0.append($1.value ?? Data()) }
        p.respond(to: requests[0], withResult: .success)
        let watch = requests[0].central
        if let message = joiners[watch.identifier, default: Joiner()].add(frame) {
            handle(message.number, message.body, watch)
        }
    }

    func handle(_ number: UInt8, _ body: Data, _ watch: CBCentral) {
        guard let call = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
              let method = call["m"] as? String else { return reply(number, ["error": "bad request"], watch) }
        guard let (port, token) = bridge() else { return reply(number, ["error": "The bridge is not set up"], watch) }
        let params = call["p"] as? [String: Any] ?? [:]
        if method == "hello" {
            let challenge = String(UUID().uuidString.prefix(18))
            trusted.remove(watch.identifier)
            challenges[watch.identifier] = challenge
            return reply(number, ["proof": proof("mac", params["n"] as? String ?? "", token), "n": challenge], watch)
        }
        if method == "auth" {
            let challenge = challenges.removeValue(forKey: watch.identifier)
            let ok = challenge.map { params["proof"] as? String == proof("watch", $0, token) } ?? false
            if ok { trusted.insert(watch.identifier) }
            log(ok ? "Watch connected" : "Refused a device with the wrong token")
            return reply(number, ["ok": ok], watch)
        }
        guard trusted.contains(watch.identifier) else { return reply(number, ["error": "wrong token"], watch) }
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/rpc")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(token, forHTTPHeaderField: "X-Token")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["method": method, "params": params])
        web.dataTask(with: request) { data, _, _ in
            guard let data = data, !data.isEmpty, data.count <= MAX_MESSAGE else {
                return self.reply(number, ["error": "The bridge did not answer"], watch)
            }
            self.send(number, data, watch)
        }.resume()
    }

    func reply(_ number: UInt8, _ value: [String: Any], _ watch: CBCentral) {
        if let data = try? JSONSerialization.data(withJSONObject: value) { send(number, data, watch) }
    }

    func send(_ number: UInt8, _ body: Data, _ watch: CBCentral) {
        // Re-encoding turns \u escapes into plain UTF-8: fewer bytes on a slow link.
        let short = (try? JSONSerialization.jsonObject(with: body)).flatMap { try? JSONSerialization.data(withJSONObject: $0) } ?? body
        queue += frames(number, short, size: max(watch.maximumUpdateValueLength, 20) - 1).map { ($0, watch) }
        drain()
    }

    func drain() {
        while let next = queue.first {
            guard manager.updateValue(next.frame, for: toWatch, onSubscribedCentrals: [next.to]) else { return }
            queue.removeFirst()
        }
    }

    func peripheralManagerIsReady(toUpdateSubscribers p: CBPeripheralManager) { drain() }
}

let app = NSApplication.shared
let helper = Helper()
app.delegate = helper
// A normal app with a Dock icon, on purpose: macOS makes a hidden one broadcast
// six times less often, and the watch then never hears it.
app.setActivationPolicy(.regular)
let awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Answering the watch")
app.run()
