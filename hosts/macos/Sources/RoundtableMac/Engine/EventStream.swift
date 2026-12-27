import Foundation

/// Reads the engine's server-sent events.
enum EventStream {
    private struct Event: Decodable {
        var type: String
        var room: String?
    }

    /// The room named by one line of the stream, or nil for pings, names and unknown events.
    static func updatedRoom(in line: String) -> String? {
        guard line.hasPrefix("data:") else { return nil }
        let event = try? JSONDecoder().decode(Event.self, from: Data(line.dropFirst(5).utf8))
        return event?.type == "room.updated" ? event?.room : nil
    }

    /// Calls `onUpdate` for every changed room until the connection ends.
    /// `onConnect` comes with the first data, up to 15 seconds after the engine accepted the connection.
    static func listen(
        port: UInt16, onConnect: () -> Void, onUpdate: (String) -> Void,
        isolation: isolated (any Actor)? = #isolation
    ) async throws {
        let (bytes, response) = try await HttpTransport.session.bytes(for: HttpTransport(port: port).eventsRequest)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        onConnect()
        for try await line in bytes.lines {
            if let room = updatedRoom(in: line) { onUpdate(room) }
        }
    }
}
