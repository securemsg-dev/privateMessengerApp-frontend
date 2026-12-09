package expo.modules.mlkittranslate

import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentifier
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class DownloadModelOptions : Record {
  @Field
  val wifiOnly: Boolean = false
}

/**
 * On-device translation + language identification with Google ML Kit.
 * Message text never leaves the phone; the only network use is ML Kit
 * downloading a language pack in downloadModel.
 */
class MlkitTranslateModule : Module() {
  private val modelManager: RemoteModelManager
    get() = RemoteModelManager.getInstance()

  private var languageIdentifier: LanguageIdentifier? = null

  // The translator for the last language pair stays open: loading a pack
  // takes a moment, and people usually translate several messages from the
  // same language in a row. Opening another pair closes it, so at most one
  // pair is held in memory. The JS service runs translations one at a time,
  // so a translator is never closed while it is still working.
  private var translatorPair: String? = null
  private var translator: Translator? = null

  override fun definition() = ModuleDefinition {
    Name("MlkitTranslate")

    Constant("supportedLanguages") {
      TranslateLanguage.getAllLanguages().sorted()
    }

    AsyncFunction("identifyLanguage") { text: String, promise: Promise ->
      identifier().identifyLanguage(text)
        .addOnSuccessListener { code -> promise.resolve(code ?: "und") }
        .addOnFailureListener { e -> promise.reject("ERR_IDENTIFY", e.message, e) }
    }

    AsyncFunction("getDownloadedModels") { promise: Promise ->
      modelManager.getDownloadedModels(TranslateRemoteModel::class.java)
        .addOnSuccessListener { models -> promise.resolve(models.map { it.language }) }
        .addOnFailureListener { e -> promise.reject("ERR_MODELS", e.message, e) }
    }

    AsyncFunction("downloadModel") { lang: String, options: DownloadModelOptions, promise: Promise ->
      val language = TranslateLanguage.fromLanguageTag(lang)
      if (language == null) {
        promise.reject("ERR_UNSUPPORTED", "ML Kit can't translate '$lang'", null)
      } else {
        val conditions = DownloadConditions.Builder()
        if (options.wifiOnly) conditions.requireWifi()
        modelManager.download(TranslateRemoteModel.Builder(language).build(), conditions.build())
          .addOnSuccessListener { promise.resolve(null) }
          .addOnFailureListener { e -> promise.reject("ERR_DOWNLOAD", e.message, e) }
      }
    }

    AsyncFunction("deleteModel") { lang: String, promise: Promise ->
      val language = TranslateLanguage.fromLanguageTag(lang)
      if (language == null || language == TranslateLanguage.ENGLISH) {
        // Nothing to delete: not a translation language, or English (built in).
        promise.resolve(null)
      } else {
        closeTranslatorUsing(language)
        modelManager.deleteDownloadedModel(TranslateRemoteModel.Builder(language).build())
          .addOnSuccessListener { promise.resolve(null) }
          .addOnFailureListener { e -> promise.reject("ERR_DELETE", e.message, e) }
      }
    }

    AsyncFunction("translate") { text: String, from: String, to: String, promise: Promise ->
      val source = TranslateLanguage.fromLanguageTag(from)
      val target = TranslateLanguage.fromLanguageTag(to)
      if (source == null || target == null) {
        promise.reject("ERR_UNSUPPORTED", "ML Kit can't translate '$from' to '$to'", null)
      } else {
        translatorFor(source, target).translate(text)
          .addOnSuccessListener { result -> promise.resolve(result ?: "") }
          .addOnFailureListener { e -> promise.reject("ERR_TRANSLATE", e.message, e) }
      }
    }

    OnDestroy {
      synchronized(this@MlkitTranslateModule) {
        translator?.close()
        translator = null
        translatorPair = null
        languageIdentifier?.close()
        languageIdentifier = null
      }
    }
  }

  @Synchronized
  private fun identifier(): LanguageIdentifier =
    languageIdentifier ?: LanguageIdentification.getClient().also { languageIdentifier = it }

  @Synchronized
  private fun translatorFor(source: String, target: String): Translator {
    val pair = "$source>$target"
    val current = translator
    if (current != null && translatorPair == pair) return current
    current?.close()
    val created = Translation.getClient(
      TranslatorOptions.Builder()
        .setSourceLanguage(source)
        .setTargetLanguage(target)
        .build()
    )
    translator = created
    translatorPair = pair
    return created
  }

  /** Release the open translator before its language pack is deleted. */
  @Synchronized
  private fun closeTranslatorUsing(language: String) {
    val pair = translatorPair ?: return
    if (pair.split(">").contains(language)) {
      translator?.close()
      translator = null
      translatorPair = null
    }
  }
}
