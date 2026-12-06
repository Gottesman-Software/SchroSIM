import SwiftUI

@main
struct SchroSIMStudioApp: App {
    @StateObject private var store = StudioStore()

    var body: some Scene {
        WindowGroup("SchroSIM") {
            StudioAppShellView()
                .environmentObject(store)
                .frame(minWidth: 1640, minHeight: 900)
                .preferredColorScheme(store.theme == .black ? .dark : .light)
                .onAppear { store.openLaunchArgumentIfPresent() }
        }
        .defaultSize(width: 1720, height: 980)
    }
}
