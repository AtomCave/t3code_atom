package expo.modules.t3talkie

import android.os.Handler
import android.os.Looper
import com.t3tools.talkie.TalkieCentral
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3TalkieModule : Module() {
  private val central = lazy {
    TalkieCentral(requireNotNull(appContext.reactContext).applicationContext) { snapshot ->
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

    OnActivityEntersBackground {
      if (central.isInitialized()) central.value.stopTest()
    }

    OnDestroy {
      Handler(Looper.getMainLooper()).post {
        if (central.isInitialized()) central.value.close()
      }
    }
  }
}
