"""Turn a watch recording into text.

The Zepp OS recorder writes Opus packets one after another, each preceded by
an 8-byte header (4-byte big-endian length, 4 bytes we ignore), 16 kHz mono.
That is not a file any decoder opens, so the packets are re-wrapped into a
standard Ogg Opus stream in memory and handed to Whisper.
"""
import io
import struct
import threading

_FRAME_48K = (  # samples per frame at 48 kHz, by TOC config number
    [480, 960, 1920, 2880] * 3 + [480, 960] * 2 + [120, 240, 480, 960] * 4
)


def _crc_table():
    table = []
    for i in range(256):
        r = i << 24
        for _ in range(8):
            r = ((r << 1) ^ 0x04C11DB7) if r & 0x80000000 else (r << 1)
        table.append(r & 0xFFFFFFFF)
    return table


_CRC = _crc_table()


def _page(serial, seq, granule, packet, flags=0):
    lacing = b"\xff" * (len(packet) // 255) + bytes([len(packet) % 255])
    head = struct.pack("<4sBBqIIIB", b"OggS", 0, flags, granule, serial, seq, 0, len(lacing)) + lacing
    crc = 0
    for b in head + packet:
        crc = ((crc << 8) & 0xFFFFFFFF) ^ _CRC[((crc >> 24) ^ b) & 0xFF]
    return head[:22] + struct.pack("<I", crc) + head[26:] + packet


def packets(raw):
    """Split a watch recording into its Opus packets."""
    out, pos = [], 0
    while pos + 8 <= len(raw):
        (n,) = struct.unpack(">I", raw[pos:pos + 4])
        if n == 0 or pos + 8 + n > len(raw):
            break
        out.append(raw[pos + 8:pos + 8 + n])
        pos += 8 + n
    return out


def _samples(packet):
    toc = packet[0]
    frames = (1, 2, 2, packet[1] & 0x3F if len(packet) > 1 else 1)[toc & 3]
    return _FRAME_48K[toc >> 3] * frames


def to_ogg(raw, rate=16000):
    pkts = packets(raw)
    if not pkts:
        raise ValueError("no audio in recording")
    serial = 0x636C6177
    head = struct.pack("<8sBBHIhB", b"OpusHead", 1, 1, 312, rate, 0, 0)
    tags = b"OpusTags" + struct.pack("<I", 5) + b"watch" + struct.pack("<I", 0)
    out = [_page(serial, 0, 0, head, flags=2), _page(serial, 1, 0, tags)]
    granule = 0
    for i, p in enumerate(pkts):
        granule += _samples(p)
        out.append(_page(serial, i + 2, granule, p, flags=4 if i == len(pkts) - 1 else 0))
    return b"".join(out), granule / 48000.0


_model = None
_model_lock = threading.Lock()


def ready():
    """False while the model is still being loaded (or downloaded) by another
    thread: a request should not sit waiting for that."""
    return _model is not None or not _model_lock.locked()


def model(name):
    global _model
    with _model_lock:
        if _model is None:
            from faster_whisper import WhisperModel
            _model = WhisperModel(name, device="cpu", compute_type="int8")
        return _model


def transcribe(raw, model_name="small", language="en"):
    """Return (text, seconds_of_audio) for a watch recording."""
    ogg, seconds = to_ogg(raw)
    segments, _ = model(model_name).transcribe(
        io.BytesIO(ogg), language=language or None, beam_size=5, condition_on_previous_text=False)
    return " ".join(s.text.strip() for s in segments).strip(), seconds
