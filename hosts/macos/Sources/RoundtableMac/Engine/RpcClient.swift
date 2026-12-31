import Foundation

/// Carries one encoded request to the engine. Tests replace it.
protocol RpcTransport: Sendable {
    func post(_ body: Data, timeout: TimeInterval) async throws -> Data
}

struct EngineHealth: Decodable, Sendable {
    var ok: Bool
    var online: Bool
    var version: String?
}

struct HttpTransport: RpcTransport {
    let port: UInt16

    /// Never uses a proxy: everything stays on this Mac.
    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        // The default of six is soon taken by drafts and answers under way. A stop would then wait for them.
        configuration.httpMaximumConnectionsPerHost = 32
        configuration.timeoutIntervalForResource = 7 * 24 * 3600
        return URLSession(configuration: configuration)
    }()

    private func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(port)\(path)")! }

    var eventsRequest: URLRequest {
        // The engine sends a ping every 15 seconds.
        var request = URLRequest(url: url("/api/events"), timeoutInterval: 45)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        return request
    }

    /// Nil unless a Roundtable engine answers on the port.
    func health() async -> EngineHealth? {
        let request = URLRequest(url: url("/api/health"), timeoutInterval: 2)
        guard let (data, _) = try? await Self.session.data(for: request),
            let health = try? JSONDecoder().decode(EngineHealth.self, from: data),
            health.ok, health.online
        else { return nil }
        return health
    }

    func post(_ body: Data, timeout: TimeInterval) async throws -> Data {
        var request = URLRequest(url: url("/api/rpc"), timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do {
            return try await Self.session.data(for: request).0
        } catch {
            // URLSession reports a cancelled task as an error of its own.
            if error is CancellationError || (error as? URLError)?.code == .cancelled { throw CancellationError() }
            throw UserError(tr("无法连接圆桌引擎，正在重试", "Cannot connect to the engine. Retrying…"))
        }
    }
}

/// An error the engine reported, already worded for the user.
struct ServerError: LocalizedError, Equatable {
    var message: String
    var errorDescription: String? { Labels.diagnostic(message) }

    /// An older engine does not know the method.
    var isUnknownMethod: Bool { message.hasPrefix("未知方法") }
}

/// Typed `POST /api/rpc`: `{"method", "params"}` in, `{"ok", "result"}` or `{"ok", "error"}` out.
struct RpcClient: Sendable {
    let transport: any RpcTransport

    /// Drafting a plan answers only when the draft is done.
    static let draftTimeout: TimeInterval = 3600
    static let defaultTimeout: TimeInterval = 180

    private struct Request<Params: Encodable>: Encodable {
        var method: String
        var params: Params
    }

    private struct Reply<Result: Decodable>: Decodable {
        var ok: Bool
        var result: Result?
        var error: String?
    }

    private struct Status: Decodable {
        var ok: Bool
        var error: String?
    }

    func call<Result: Decodable>(
        _ method: String, _ params: some Encodable, timeout: TimeInterval = defaultTimeout
    ) async throws -> Result {
        let body = try JSONEncoder().encode(Request(method: method, params: params))
        let data = try await transport.post(body, timeout: timeout)
        guard let status = try? JSONDecoder().decode(Status.self, from: data) else {
            throw ServerError(message: tr("圆桌引擎返回了无法识别的内容", "Unrecognized engine response"))
        }
        guard status.ok else {
            throw ServerError(message: status.error ?? tr("圆桌引擎未能完成请求", "The engine could not complete the request."))
        }
        guard let result = try? JSONDecoder().decode(Reply<Result>.self, from: data).result else {
            throw ServerError(
                message: tr("\(method) 的返回内容与此版本不符，请更新圆桌", "Incompatible response from \(method). Update Roundtable."))
        }
        return result
    }
}
