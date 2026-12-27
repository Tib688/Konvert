import ActivityKit
import SwiftUI
import WidgetKit

@main
struct IslandBundle: WidgetBundle {
    var body: some Widget { Island() }
}

private let lime = Color(red: 0.776, green: 0.957, blue: 0.361)

struct Island: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: Transfer.self) { context in
            Banner(s: context.state, stale: context.isStale)
                .activityBackgroundTint(Color(red: 0.047, green: 0.055, blue: 0.075))
                .activitySystemActionForegroundColor(lime)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Mark(done: s.done).frame(width: 28, height: 28).padding(.leading, 6).frame(maxHeight: .infinity)
                }
                DynamicIslandExpandedRegion(.center) {
                    Words(s: s, stale: context.isStale)
                }
                DynamicIslandExpandedRegion(.trailing, priority: 1) {
                    Percent(s: s).font(.headline).padding(.trailing, 8).frame(maxHeight: .infinity)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if !s.done { Bar(s: s).padding(.horizontal, 14).padding(.top, 8).padding(.bottom, 4) }
                }
            } compactLeading: {
                Mark(done: s.done).frame(width: 18, height: 18).padding(.leading, 2)
            } compactTrailing: {
                Percent(s: s).font(.footnote.weight(.semibold))
            } minimal: {
                Ring(s: s)
            }
            .keylineTint(lime)
            .widgetURL(URL(string: "konvert://open/dl"))
        }
    }
}

/// Lock Screen
private struct Banner: View {
    let s: Transfer.ContentState
    let stale: Bool

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 14) {
                Mark(done: s.done).frame(width: 28, height: 28)
                Words(s: s, stale: stale)
                Percent(s: s).font(.title3.weight(.semibold))
            }
            if !s.done { Bar(s: s) }
        }
        .foregroundStyle(.white)
        .padding(16)
        .widgetURL(URL(string: "konvert://open/dl"))
    }
}

private struct Words: View {
    let s: Transfer.ContentState
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(s.title).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
            Text(stale && !s.done ? say("Ouvre Konvert pour voir où ça en est", "Open Konvert to see the progress", "Öffne Konvert für den aktuellen Stand") : s.text)
                .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Konvert's arrows, then a tick once the file is ready
private struct Mark: View {
    let done: Bool

    var body: some View {
        Group {
            if done {
                Image(systemName: "checkmark").resizable().scaledToFit().fontWeight(.bold).padding(2)
            } else {
                Image("Loop").resizable().scaledToFit()
            }
        }
        .foregroundStyle(lime)
        .accessibilityLabel("Konvert")
    }
}

private struct Percent: View {
    let s: Transfer.ContentState

    var body: some View {
        if let p = s.progress, !s.done {
            Text("\(Int(p * 100)) %").monospacedDigit().foregroundStyle(lime).contentTransition(.numericText()).lineLimit(1).fixedSize()
        }
    }
}

private struct Bar: View {
    let s: Transfer.ContentState

    var body: some View {
        ProgressView(value: s.progress ?? 0).tint(lime).accessibilityHidden(s.progress == nil)
    }
}

/// When another app shares the island, only the ring stays
private struct Ring: View {
    let s: Transfer.ContentState

    var body: some View {
        if s.done {
            Mark(done: true).frame(width: 16, height: 16)
        } else {
            ZStack {
                Circle().stroke(lime.opacity(0.28), lineWidth: 3)
                Circle().trim(from: 0, to: s.progress ?? 0).stroke(lime, style: .init(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90))
            }
            .padding(3)
        }
    }
}
