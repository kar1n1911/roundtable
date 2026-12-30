import Foundation

extension StudioStore {
    func refreshProviderStatuses() async {
        guard !isProbingProviders, savingProviders.isEmpty else { return }
        isProbingProviders = true
        defer { isProbingProviders = false }
        do {
            try await loadProviders()
            providerError = nil
        } catch {
            providerError = error.localizedDescription
        }
    }

    func configureProvider(_ params: ConfigureProviderParams) async throws {
        guard !isProbingProviders, savingProviders.isEmpty, savingProviders.insert(params.id).inserted else {
            throw UserError(tr("正在更新，请稍后重试", "Update in progress. Try again shortly."))
        }
        defer { savingProviders.remove(params.id) }
        let updated = try await rpc.configureProvider(params)
        if let index = providerStatuses.firstIndex(where: { $0.id == updated.id }) {
            providerStatuses[index] = updated
        } else {
            providerStatuses.append(updated)
        }
        await reloadAfterChange()
    }

    func removeProvider(id: String) async throws {
        guard !isProbingProviders, savingProviders.isEmpty else {
            throw UserError(tr("正在更新，请稍后重试", "Update in progress. Try again shortly."))
        }
        savingProviders.insert(id)
        defer { savingProviders.remove(id) }
        providerStatuses = try await rpc.removeProvider(id: id)
        providers.removeAll { $0.id == id }
        await reloadAfterChange()
    }

    private func loadProviders() async throws {
        async let statuses = rpc.providerStatuses()
        providers = try await rpc.providers()
        providerStatuses = try await statuses
        providerError = nil
    }

    private func reloadAfterChange() async {
        // A failed refresh must not cause the user to repeat a successful write.
        do { try await loadProviders() } catch { providerError = error.localizedDescription }
    }

    func testProvider(id: String, model: String?) async throws -> ProviderTestResult {
        try await rpc.testProvider(id: id, model: model)
    }
}
