import SwiftUI

/// The pipeline of a round, each seat's state, and the controls to retry, skip or cancel.
struct StudyProgressCard: View {
    @Environment(StudioStore.self) private var store
    var study: StudyView

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Heading("研究进度")
                Spacer()
                if study.isActive {
                    ElapsedTime(study: study)
                    ActionButton("取消研究", symbol: "stop.fill", kind: .danger, action: requestCancel)
                        .disabled(study.round.isEmpty || !store.isOnline)
                } else {
                    Badge(Labels.phase(study.phase), study.phase == "done" ? \.good : \.neutral)
                }
            }
            HStack(alignment: .top, spacing: 12) {
                ForEach(Array(study.stages.enumerated()), id: \.element) { index, stage in
                    StageStep(number: index + 1, stage: stage, study: study)
                }
            }
            if study.isActive, !study.seats.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: 10, alignment: .top)], spacing: 10) {
                    ForEach(study.seats) { SeatStatus(seat: $0, study: study) }
                }
            }
        }
        .card()
        .animation(.spring(duration: 0.4), value: study)
    }

    private func requestCancel() {
        let command = ResearchCommand.cancel(room: store.room, round: study.round)
        store.confirmation = ConfirmRequest(
            title: "取消本轮研究？", message: "未公开的稿件会丢弃，已发送的请求可能继续运行。", actionLabel: "取消研究",
            isDestructive: true
        ) { try await store.execute(.research(command)) }
    }
}

struct ElapsedTime: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var study: StudyView

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { timeline in
            let seen = store.firstSeen[study.round].map { timeline.date.timeIntervalSince($0) } ?? 0
            Text(Labels.clock(study.elapsedSeconds ?? seen)).font(theme.mono).monospacedDigit()
        }
        .foregroundStyle(theme.muted)
        .help(study.elapsedSeconds == nil ? "从本应用首次看到这一轮开始计时" : "本轮用时")
    }
}

private struct StageStep: View {
    @Environment(\.rtTheme) private var theme
    var number: Int
    var stage: String
    var study: StudyView

    var body: some View {
        let status = study.isActive || study.published.contains(stage) ? study.status(of: stage) : .waiting
        let isReached = status == .published || status == .running
        VStack(alignment: .leading, spacing: 5) {
            Capsule().fill(isReached ? theme.accent : theme.line).frame(height: 3)
            HStack(spacing: 5) {
                Text("0\(number)").font(theme.mono).foregroundStyle(theme.muted)
                Text(Labels.phase(stage)).fontWeight(isReached ? .medium : .regular).lineLimit(1)
                if status == .published {
                    Image(systemName: "checkmark").imageScale(.small).foregroundStyle(theme.good.ink)
                }
                if status == .running { WorkingDot() }
            }
            Hint(study.statusLabel(of: stage))
        }
        .foregroundStyle(isReached ? theme.ink : theme.muted)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct SeatStatus: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var seat: StudyView.Seat
    var study: StudyView

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(seat.who).fontWeight(.medium).lineLimit(1)
                Spacer()
                if !seat.needsRetry { WorkingDot() }
                Badge(seat.needsRetry ? "需重试" : Labels.phase(seat.state), seat.needsRetry ? \.warn : \.info)
            }
            if seat.attempts > 1 { Hint("第 \(seat.attempts) 次") }
            if !seat.reason.isEmpty { Warning(seat.reason) }
            if seat.needsRetry {
                HStack {
                    ActionButton("重试", symbol: "arrow.clockwise") {
                        try await store.execute(
                            .research(.retrySeat(room: store.room, round: study.round, member: seat.who)))
                    }
                    if study.canSkipSeat { ActionButton("跳过", kind: .danger, action: requestSkip) }
                }
            }
        }
        .padding(10)
        .background(theme.raised, in: .rect(cornerRadius: theme.controlRadius))
    }

    private func requestSkip() {
        let command = ResearchCommand.skipSeat(room: store.room, round: study.round, member: seat.who)
        store.confirmation = ConfirmRequest(
            title: "跳过 \(seat.who)？", message: "本轮后续阶段不再包含此席位，报告会标注缺席。", actionLabel: "跳过",
            isDestructive: true
        ) { try await store.execute(.research(command)) }
    }
}
