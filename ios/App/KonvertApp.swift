import SwiftUI

@main
struct KonvertApp: App {
    @Environment(\.scenePhase) private var phase
    @StateObject private var page = Page()

    var body: some Scene {
        WindowGroup {
            ZStack {
                Color("Back").ignoresSafeArea()
                PageView(page: page).ignoresSafeArea()
                if page.offline {
                    Offline { page.load() }
                }
            }
            .preferredColorScheme(.dark)
            .onOpenURL { page.open($0) }
        }
        .onChange(of: phase) { _, now in
            if now == .active { page.isBack() }
            if now == .background { page.isAway() }
        }
    }
}

private struct Offline: View {
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Text(say("Pas de connexion internet", "No internet connection", "Keine Internetverbindung"))
                .font(.title3.weight(.semibold))
            Button(say("Réessayer", "Try again", "Erneut versuchen"), action: retry)
                .buttonStyle(.borderedProminent)
                .tint(Color(red: 0.776, green: 0.957, blue: 0.361))
                .foregroundStyle(.black)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("Back"))
    }
}
