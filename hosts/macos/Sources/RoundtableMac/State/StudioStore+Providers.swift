import Foundation

extension StudioStore {
    /// The engine answers from a short-lived cache unless `force` asks for a new check.
    func refreshProviderStatuses(force: Bool = false) async {
        guard savingProviders.isEmpty else { return }
        if force && !forcingProbe { forceProbePending = true }
        guard !isProbingProviders else { return }
        isProbingProviders = true
        defer { isProbingProviders = false }
        repeat {
            forcingProbe = forceProbePending
            forceProbePending = false
            do { try await loadProviders(force: forcingProbe) } catch { providerError = error.localizedDescription }
            forcingProbe = false
        } while forceProbePending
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

    private func loadProviders(force: Bool = false) async throws {
        async let statuses = rpc.providerStatuses(force: force)
        try await loadProviderList()
        update(\.providerStatuses, try await statuses)
        update(\.providerError, nil)
    }

    func loadProviderList() async throws {
        providerListVersion += 1
        let version = providerListVersion
        let list = try await rpc.providers()
        if version == providerListVersion { update(\.providers, list) }
    }

    private func reloadAfterChange() async {
        // A failed refresh must not cause the user to repeat a successful write.
        do { try await loadProviders() } catch { providerError = error.localizedDescription }
    }

    func testProvider(id: String, model: String?) async throws -> ProviderTestResult {
        try await rpc.testProvider(id: id, model: model)
    }
}
