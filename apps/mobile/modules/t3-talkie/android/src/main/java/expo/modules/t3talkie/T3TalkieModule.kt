package expo.modules.t3talkie

import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.t3tools.talkie.TalkieCentral
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3TalkieModule : Module() {
  private val central = lazy {
    val context = appContext.reactContext as ReactContext
    TalkieCentral(context, buttonAudio = { voiceId, pcm ->
      // RN pauses JS timers on Android unless a headless task owns the pending turn.
      val data = Arguments.createMap().apply {
        putString("voiceId", voiceId)
        putString("pcm", pcm)
      }
      HeadlessJsTaskContext.getInstance(context).startTask(
        HeadlessJsTaskConfig("T3TalkieVoice", data, 32 * 60_000L, true)
      )
    }) { snapshot ->
      sendEvent("state", mapOf("snapshot" to snapshot))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("T3Talkie")
    Events("state")

    AsyncFunction("publish") {
      central.value.publish()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("command") { action: String, id: String ->
      central.value.command(action, id)
    }.runOnQueue(Queues.MAIN)

    OnActivityEntersForeground {
      if (central.isInitialized()) central.value.resume()
    }

    OnActivityEntersBackground {
      if (central.isInitialized()) central.value.pause()
    }

    OnDestroy {
      Handler(Looper.getMainLooper()).post {
        if (central.isInitialized()) central.value.close()
      }
    }
  }
}
