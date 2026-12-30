import SwiftUI

/// The pipeline of a round, each seat's state, and the controls to retry, skip or cancel.
struct StudyProgressCard: View {
    @Environment(StudioStore.self) private var store
    var study: StudyView

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Heading(tr("研究进度", "Research progress"))
                Spacer()
                if study.isActive {
                    ElapsedTime(study: study)
                    ActionButton(
                        tr("取消研究", "Cancel Research"), symbol: "stop.fill", kind: .danger, action: requestCancel
                    )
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
            title: tr("取消本轮研究？", "Cancel this round?"),
            message: tr("未公开的稿件会丢弃，已发送的请求可能继续运行。", "Unpublished drafts will be lost. Sent requests may keep running."),
            actionLabel: tr("取消研究", "Cancel Research"),
            isDestructive: true, place: .archive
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
        .help(
            study.elapsedSeconds == nil
                ? tr("从本应用首次看到这一轮开始计时", "Timed from when this app first saw the round") : tr("本轮用时", "Elapsed time"))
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
                Badge(
                    seat.needsRetry ? tr("需重试", "Retry needed") : Labels.phase(seat.state),
                    seat.needsRetry ? \.warn : \.info)
            }
            if seat.attempts > 1 { Hint(tr("第 \(seat.attempts) 次", "Attempt \(seat.attempts)")) }
            if !seat.reason.isEmpty { Warning(seat.reason) }
            if seat.needsRetry {
                HStack {
                    ActionButton(tr("重试", "Retry"), symbol: "arrow.clockwise") {
                        try await store.execute(
                            .research(.retrySeat(room: store.room, round: study.round, member: seat.who)))
                    }
                    if study.canSkipSeat { ActionButton(tr("跳过", "Skip"), kind: .danger, action: requestSkip) }
                }
            }
        }
        .padding(10)
        .background(theme.raised, in: .rect(cornerRadius: theme.controlRadius))
    }

    private func requestSkip() {
        let command = ResearchCommand.skipSeat(room: store.room, round: study.round, member: seat.who)
        store.confirmation = ConfirmRequest(
            title: tr("跳过 \(seat.who)？", "Skip \(seat.who)?"),
            message: tr(
                "本轮后续阶段不再包含此席位，报告会标注缺席。", "Later phases will exclude this seat. The report will note its absence."),
            actionLabel: tr("跳过", "Skip"),
            isDestructive: true, place: .archive
        ) { try await store.execute(.research(command)) }
    }
}
