package com.fcztcx.voice

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** ADR-0014 internal candidate. No recognizer, permission prompt or audio at module initialization;
 * the JS candidate policy decides whether this module is reachable at all. */
class IdoVoiceInputModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private class Session(val id: String, val promise: Promise, val activity: Activity) {
    var permissionGranted = false
    var recognizer: SpeechRecognizer? = null
    var observer: LifecycleEventObserver? = null
    var deadline: Runnable? = null
    var processing = false
  }
  private var current: Session? = null

  override fun definition() = ModuleDefinition {
    Name("IdoVoiceInput")
    Events("listening", "processing")
    AsyncFunction("start") { id: String, promise: Promise -> start(id, promise) }.runOnQueue(Queues.MAIN)
    Function("finish") { id: String -> main.post { current?.takeIf { it.id == id }?.let(::finish) } }
    Function("cancel") { id: String -> main.post { current?.takeIf { it.id == id }?.let { fail(it, "interrupted") } } }
    OnActivityDestroys { main.post { current?.let { fail(it, "interrupted") } } }
    OnDestroy { main.post { current?.let { fail(it, "interrupted") } } }
  }

  private fun start(id: String, promise: Promise) {
    if (current != null) { reject(promise, "busy"); return }
    val activity = appContext.currentActivity
    val lifecycle = (activity as? LifecycleOwner)?.lifecycle
    val permissions = appContext.permissions
    if (activity == null || lifecycle == null || activity.isFinishing || activity.isDestroyed ||
      lifecycle.currentState != Lifecycle.State.RESUMED) {
      reject(promise, "interrupted"); return
    }
    if (permissions == null) { reject(promise, "unavailable"); return }
    try {
      if (!SpeechRecognizer.isRecognitionAvailable(activity)) { reject(promise, "recognizer-unavailable"); return }
      val session = Session(id, promise, activity)
      current = session
      session.observer = LifecycleEventObserver { _, event ->
        if (current === session) {
          when (event) {
            Lifecycle.Event.ON_STOP, Lifecycle.Event.ON_DESTROY -> fail(session, "interrupted")
            // Permission dialogs may pause the activity; no audio exists until permission and RESUMED.
            Lifecycle.Event.ON_PAUSE -> if (session.recognizer != null) fail(session, "interrupted")
            Lifecycle.Event.ON_RESUME -> beginWhenResumed(session)
            else -> Unit
          }
        }
      }
      lifecycle.addObserver(session.observer!!)
      permissions.askForPermissions({ response ->
        main.post {
          if (current === session) {
            if (response[Manifest.permission.RECORD_AUDIO]?.status != PermissionsStatus.GRANTED) {
              fail(session, "permission-denied")
            } else {
              session.permissionGranted = true
              beginWhenResumed(session)
            }
          }
        }
      }, Manifest.permission.RECORD_AUDIO)
    } catch (_: SecurityException) {
      current?.let { fail(it, "permission-denied") } ?: reject(promise, "permission-denied")
    } catch (_: Exception) {
      current?.let { fail(it, "failed") } ?: reject(promise, "failed")
    }
  }

  private fun beginWhenResumed(session: Session) {
    if (current !== session || !session.permissionGranted || session.recognizer != null) return
    if ((session.activity as LifecycleOwner).lifecycle.currentState != Lifecycle.State.RESUMED) return
    try {
      val recognizer = SpeechRecognizer.createSpeechRecognizer(session.activity)
      session.recognizer = recognizer
      recognizer.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
          if (current === session && !session.processing) sendEvent("listening", mapOf("id" to session.id))
        }
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit // Never store raw audio.
        override fun onEndOfSpeech() { processing(session) }
        override fun onPartialResults(partialResults: Bundle?) = Unit // Draft insertion is final-only.
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
        override fun onResults(results: Bundle?) {
          if (current !== session) return
          val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            ?.firstOrNull()?.trim().orEmpty()
          if (text.isEmpty()) fail(session, "no-speech")
          else resolve(session, mapOf("status" to "recognized", "text" to text))
        }
        override fun onError(error: Int) {
          val code = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "permission-denied"
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
            SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "network"
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "busy"
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "recognizer-unavailable"
            else -> "failed"
          }
          fail(session, code)
        }
      })
      recognizer.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        // Hold to talk: the person ends the utterance by releasing, so tolerate short pauses (hint; recognizers may ignore it).
        putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3_000L)
        putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3_000L)
      })
      // Also bounds a recognizer that never emits its first callback.
      if (current === session && !session.processing) schedule(session, 60_000) { finish(session) }
    } catch (_: SecurityException) { fail(session, "permission-denied") }
    catch (_: Exception) { fail(session, "failed") }
  }

  private fun processing(session: Session) {
    if (current !== session || session.processing) return
    session.processing = true
    sendEvent("processing", mapOf("id" to session.id))
    schedule(session, 10_000) { fail(session, "no-speech") }
  }

  private fun finish(session: Session) {
    if (current !== session || session.processing || session.recognizer == null) return
    processing(session)
    try { session.recognizer?.stopListening() }
    catch (_: Exception) { fail(session, "failed") }
  }

  private fun schedule(session: Session, delay: Long, action: () -> Unit) {
    session.deadline?.let(main::removeCallbacks)
    session.deadline = Runnable { if (current === session) action() }
    main.postDelayed(session.deadline!!, delay)
  }

  private fun reject(promise: Promise, code: String) {
    promise.resolve(mapOf("status" to "failed", "code" to code))
  }
  private fun fail(session: Session, code: String) {
    resolve(session, mapOf("status" to "failed", "code" to code))
  }

  private fun resolve(session: Session, result: Map<String, String>) {
    if (current !== session) return
    current = null // Fence synchronous/late callbacks before cancelling and destroying.
    session.deadline?.let(main::removeCallbacks)
    session.observer?.let { (session.activity as LifecycleOwner).lifecycle.removeObserver(it) }
    val recognizer = session.recognizer
    session.recognizer = null
    var cleanupFailed = false
    try { recognizer?.cancel() } catch (_: Exception) { cleanupFailed = true }
    finally { try { recognizer?.destroy() } catch (_: Exception) { cleanupFailed = true } }
    if (cleanupFailed) reject(session.promise, "failed") else session.promise.resolve(result)
  }
}
