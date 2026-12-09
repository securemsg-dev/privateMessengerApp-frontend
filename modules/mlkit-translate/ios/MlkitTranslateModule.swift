import ExpoModulesCore
import MLKitLanguageID
import MLKitTranslate

struct DownloadModelOptions: Record {
  @Field
  var wifiOnly: Bool = false
}

/**
 On-device translation + language identification with Google ML Kit.
 Message text never leaves the phone; the only network use is ML Kit
 downloading a language pack in downloadModel.
 */
public class MlkitTranslateModule: Module {
  private lazy var languageId = LanguageIdentification.languageIdentification()

  // Same single warm translator as on Android (see MlkitTranslateModule.kt):
  // the last language pair stays loaded; another pair replaces it.
  private let lock = NSLock()
  private var translatorPair: String?
  private var translator: Translator?

  public func definition() -> ModuleDefinition {
    Name("MlkitTranslate")

    Constant("supportedLanguages") {
      TranslateLanguage.allLanguages().map { $0.rawValue }.sorted()
    }

    AsyncFunction("identifyLanguage") { (text: String, promise: Promise) in
      self.languageId.identifyLanguage(for: text) { code, error in
        if let error = error {
          promise.reject("ERR_IDENTIFY", error.localizedDescription)
        } else {
          promise.resolve(code ?? "und")
        }
      }
    }

    AsyncFunction("getDownloadedModels") { () -> [String] in
      ModelManager.modelManager().downloadedTranslateModels.map { $0.language.rawValue }
    }

    AsyncFunction("downloadModel") { (lang: String, options: DownloadModelOptions, promise: Promise) in
      guard let language = Self.language(lang) else {
        promise.reject("ERR_UNSUPPORTED", "ML Kit can't translate '\(lang)'")
        return
      }
      if language == .english {
        promise.resolve(nil) // built in
        return
      }
      // A translator from this language into English downloads exactly this
      // language's pack (English is built in) and calls back when done.
      let downloader = Translator.translator(
        options: TranslatorOptions(sourceLanguage: language, targetLanguage: .english))
      let conditions = ModelDownloadConditions(
        allowsCellularAccess: !options.wifiOnly,
        allowsBackgroundDownloading: true)
      downloader.downloadModelIfNeeded(with: conditions) { error in
        withExtendedLifetime(downloader) {
          if let error = error {
            promise.reject("ERR_DOWNLOAD", error.localizedDescription)
          } else {
            promise.resolve(nil)
          }
        }
      }
    }

    AsyncFunction("deleteModel") { (lang: String, promise: Promise) in
      guard let language = Self.language(lang), language != .english else {
        // Nothing to delete: not a translation language, or English (built in).
        promise.resolve(nil)
        return
      }
      self.releaseTranslator(using: language)
      let model = TranslateRemoteModel.translateRemoteModel(language: language)
      ModelManager.modelManager().deleteDownloadedModel(model) { error in
        if let error = error {
          promise.reject("ERR_DELETE", error.localizedDescription)
        } else {
          promise.resolve(nil)
        }
      }
    }

    AsyncFunction("translate") { (text: String, from: String, to: String, promise: Promise) in
      guard let source = Self.language(from), let target = Self.language(to) else {
        promise.reject("ERR_UNSUPPORTED", "ML Kit can't translate '\(from)' to '\(to)'")
        return
      }
      let translator = self.translator(from: source, to: target)
      translator.translate(text) { result, error in
        withExtendedLifetime(translator) {
          if let error = error {
            promise.reject("ERR_TRANSLATE", error.localizedDescription)
          } else {
            promise.resolve(result ?? "")
          }
        }
      }
    }
  }

  /** The ML Kit language for a BCP-47 code, or nil when it can't be translated. */
  private static func language(_ code: String) -> TranslateLanguage? {
    let language = TranslateLanguage(rawValue: code)
    return TranslateLanguage.allLanguages().contains(language) ? language : nil
  }

  private func translator(from source: TranslateLanguage, to target: TranslateLanguage) -> Translator {
    lock.lock()
    defer { lock.unlock() }
    let pair = "\(source.rawValue)>\(target.rawValue)"
    if let current = translator, translatorPair == pair {
      return current
    }
    let created = Translator.translator(
      options: TranslatorOptions(sourceLanguage: source, targetLanguage: target))
    translator = created
    translatorPair = pair
    return created
  }

  /** Drop the open translator before its language pack is deleted. */
  private func releaseTranslator(using language: TranslateLanguage) {
    lock.lock()
    defer { lock.unlock() }
    guard let pair = translatorPair,
          pair.split(separator: ">").contains(Substring(language.rawValue)) else {
      return
    }
    translator = nil
    translatorPair = nil
  }
}
