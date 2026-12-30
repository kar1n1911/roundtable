import Foundation

extension StudioStore {
    func refreshProviderStatuses() async {
        guard !isProbingProviders, savingProviders.isEmpty else { return }
        isProbingProviders = true
        defer { isProbingProviders = false }
        do {
            providerStatuses = try await rpc.providerStatuses()
            providerError = nil
        } catch {
            providerError = error.localizedDescription
        }
    }

    func configureProvider(_ params: ConfigureProviderParams) async throws {
        guard !isProbingProviders, savingProviders.insert(params.id).inserted else {
            throw UserError(tr("正在更新，请稍后重试", "Update in progress. Try again shortly."))
        }
        defer { savingProviders.remove(params.id) }
        let updated = try await rpc.configureProvider(params)
        if let index = providerStatuses.firstIndex(where: { $0.id == updated.id }) {
            providerStatuses[index] = updated
        } else {
            providerStatuses.append(updated)
        }
        if let list = try? await rpc.providers() { providers = list }
    }

    func testProvider(id: String, model: String?) async throws -> ProviderTestResult {
        try await rpc.testProvider(id: id, model: model)
    }
}
