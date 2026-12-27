import SwiftUI

/// 「讨论 · 协同」: the room's timeline and a composer with mentions.
struct DiscussionWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        PageLayout(maxWidth: 860, startsAtBottom: true) {
            if snapshot.events.isEmpty { Hint("还没有讨论。写下第一条消息，用 @ 指定成员。") }
            LazyVStack(alignment: .leading, spacing: 6) {
                ForEach(snapshot.events) { event in
                    MessageRow(event: event, role: snapshot.peers.first { $0.who == event.who }?.role)
                }
                ForEach(snapshot.enabledMembers.filter(\.isWorking)) { member in
                    HStack(spacing: 7) {
                        WorkingDot()
                        Hint("\(member.who) 正在回复…")
                    }
                    .padding(.horizontal, 14)
                }
            }
        } footer: {
            if store.isRoomBusy {
                Hint("研究或计划进行中，结束后可继续讨论。").floatingNote()
            } else {
                MessageComposer(members: snapshot.enabledMembers)
            }
        }
    }
}

private struct MessageRow: View {
    /// Longer messages start collapsed.
    private static let collapseLength = 3000

    @Environment(\.rtTheme) private var theme
    var event: BoardEvent
    var role: String?
    @State private var isExpanded = false

    var body: some View {
        let isMine = event.who == userName
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(isMine ? "我" : event.who).fontWeight(.semibold)
                if let role { Badge(Labels.role(role)) }
                if let label = Labels.event(event) { Badge(label, \.info) }
                Spacer()
                Text(Labels.eventTime(event.at)).font(theme.mono).foregroundStyle(theme.muted)
            }
            if event.body.count > Self.collapseLength, !isExpanded {
                Text(event.body.shortened(to: 200)).foregroundStyle(theme.muted)
                Button("展开全文") { isExpanded = true }.rtButton(.ghost)
            } else if isMine {
                Text(event.body).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            } else {
                NativeMarkdownView(source: event.body)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isMine ? theme.accent.opacity(0.09) : .clear, in: .rect(cornerRadius: theme.cardRadius))
    }
}

private struct MessageComposer: View {
    @Environment(StudioStore.self) private var store
    var members: [MemberRecord]

    var body: some View {
        @Bindable var store = store
        VStack(alignment: .leading, spacing: 9) {
            ComposerEditor(text: $store.draft.message, placeholder: "向团队发言，@ 可指定成员，写「大家」请全员回应")
            HStack(alignment: .bottom) {
                FlowLayout(spacing: 4) {
                    ForEach(["大家"] + members.map(\.who), id: \.self) { name in
                        Button("@\(name)") { mention(name) }.rtButton(.ghost)
                    }
                }
                Spacer()
                ActionButton("发送", symbol: "arrow.up", kind: .primary, action: send)
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!store.isOnline)
                    .help("⌘↩")
            }
        }
        .floatingBar()
    }

    private func mention(_ name: String) {
        let text = store.draft.message
        let separator = text.isEmpty || text.last?.isWhitespace == true ? "" : " "
        store.draft.message = "\(text)\(separator)@\(name) "
    }

    private func send() async throws {
        let room = store.room
        let body = store.draft.message.trimmed
        guard !body.isEmpty else { throw UserError("请先输入内容") }
        try await store.execute(.discussion(.say(room: room, body: body)))
        store.clearSent(\.message, body, in: room)
    }
}
