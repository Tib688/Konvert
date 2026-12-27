import Foundation

/// French, English or German, like the rest of Konvert
func say(_ fr: String, _ en: String, _ de: String) -> String {
    switch Locale.preferredLanguages.first?.prefix(2) {
    case "fr": fr
    case "de": de
    default: en
    }
}
