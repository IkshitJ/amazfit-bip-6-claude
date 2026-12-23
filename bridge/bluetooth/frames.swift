// How messages are cut up for Bluetooth. watch/utils/link.js does the same.
//
// A message is JSON text split into frames: one byte with the message number
// (0-127) plus 128 on the last frame, then up to `size` bytes of text. The
// first frame of a message starts its text with the total length (2 bytes),
// so a lost frame is noticed.
import Foundation

let MAX_MESSAGE = 8000

func frames(_ number: UInt8, _ body: Data, size: Int) -> [Data] {
    let whole = Data([UInt8(body.count >> 8), UInt8(body.count & 255)]) + body
    return stride(from: 0, to: whole.count, by: size).map { at in
        let end = min(at + size, whole.count)
        return Data([number & 127 | (end == whole.count ? 128 : 0)]) + whole.subdata(in: at..<end)
    }
}

/// Collects frames; returns a message once it is complete and intact.
struct Joiner {
    private var number: UInt8 = 255
    private var whole = Data()

    mutating func add(_ frame: Data) -> (number: UInt8, body: Data)? {
        guard let head = frame.first else { return nil }
        if head & 127 != number { number = head & 127; whole = Data() }
        whole.append(frame.dropFirst())
        if whole.count > MAX_MESSAGE + 2 { number = 255; whole = Data(); return nil }
        guard head & 128 != 0 else { return nil }
        let done = whole, from = number
        number = 255
        whole = Data()
        guard done.count >= 2, Int(done[0]) << 8 | Int(done[1]) == done.count - 2 else { return nil }
        return (from, done.subdata(in: 2..<done.count))
    }
}
