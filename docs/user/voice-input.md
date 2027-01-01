# Voice input

Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations. Transcripts land in your draft for review—nothing is sent to an agent until you submit.

## Talk to your desktop with AI Talkie

The desktop app creates an **AI Talkie** thread under **No project** on first launch. Choose a model there. Changing permissions in this thread immediately applies to future hardware turns. A permission selected in an older, unsent desktop draft may need to be selected again.

On Android, connect to your desktop and pair the device under **Settings → Hardware**. The phone sends audio over the paired T3 connection. The desktop transcribes it locally with the bundled Qwen3-ASR model, or its installed local voice model if Qwen is unavailable. If several desktops are available, choose one under **Voice conversation**.

After pairing, T3 Code reconnects to the last device when you open the app, turn Bluetooth back on or bring the device back into range. Choose **Disconnect** or **Cancel** to stop automatic reconnection. Choose **Reconnect** to enable it again.

With the device connected, use **Screen timeout** under **Settings → Hardware** to change how long the backlight stays on. The device remembers this setting and defaults to two minutes. If the option is missing, update the device firmware. Tap **Speaker test** or **Microphone test** to expand the controls. Collapsing a section stops that test.

Under **Settings → Hardware → Talk button mode**, choose how to record with the physical button. The device remembers your choice.

- **Hold to talk** is the default. Hold the button until you hear the tone, then release it to stop.
- **Tap to start and stop** starts recording on the first press and stops on the second. During playback, press once to interrupt the audio, then press again to start recording.

Both modes stop after 60 seconds. **Stopping a recording sends the transcript straight to the AI Talkie thread.** To test without sending, use the recording controls on the phone or choose **Stop sending transcripts**. Select the desktop again to resume.

With updated firmware, the screen briefly shows your transcript. A typing robot and timer show when the agent is working (工作中) and when the answer is being prepared for playback (整理中).

In **Settings → Voice → AI Talkie** on your desktop, choose a separate **AI Talkie summary model** or leave it off to use the cleanup model. To use a service such as DeepSeek, add it as a [text generator](./text-generation.md) first. The selected model receives the final answer. Edit **AI Talkie summary prompt** to change the length, tone or priorities. Clear it or use Reset to restore the default. Changes apply to the next summary.

After each voice request, the desktop asks the model to summarize the final answer for playback. If the model fails or produces an unusable summary, the desktop asks it to try once more. These model calls can incur charges. Only a model-generated summary is spoken. If both attempts fail, the phone reports a delivery error.

Choose **AI Talkie speech synthesis** in the same settings. With **Doubao Speech**, the desktop sends the spoken summary to Volcengine and uses your API quota. Enable Doubao TTS 3.0, then create a key in the [Doubao Speech console](https://console.volcengine.com/speech/new/setting/apikeys?projectName=default). A Volcengine Ark key won't work. Select one environment, enter the key and choose **Save**. Leave **Doubao voice ID** blank for the built-in Tuanzi voice or enter another TTS 3.0 voice ID. You can replace or remove the saved key here. The phone receives the audio and never needs the key.

**Doubao usage today** counts successful AI Talkie synthesis on this desktop from the time tracking was installed. It resets at local midnight. The estimate uses the [Doubao TTS 3.0 pay-as-you-go rate](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh). Each Chinese character counts twice. Discounts and prepaid credits can change the final charge.

To see your account’s available balance, choose **Set up balance checks**. Use a separate Volcengine IAM account with only [QueryBalanceAcct](https://docs.volcengine.com/docs/billing-center/query-balance-acct-query-user-account-balance-information?lang=zh) permission. Enter its access key ID and secret access key. These credentials are optional. People who can change the environment’s settings can see the balance. Choose **Refresh** to check it again. While Doubao is selected, the desktop checks every 30 minutes and warns you below ¥10 by default. Set the threshold to zero to stop automatic checks or remove the billing keys to disconnect billing.

**CosyVoice** is the default. Run the local CosyVoice service on your desktop at `http://127.0.0.1:50000` with the `/inference_instruct` endpoint. In **Settings → Voice → AI Talkie**, enter the **CosyVoice voice ID** registered with the service (default `自定义音色1`). Leave **CosyVoice instructions** blank for the voice's natural delivery. The local service may save the generated audio on disk.

For longer answers, the desktop splits the summary at sentence boundaries and synthesizes each part. It adjusts loudness and compresses the audio for the speaker. The phone waits until it has the whole reply, then plays it over Bluetooth as one continuous stream. Longer replies can take more time to start. Press the talk button to interrupt the entire reply. The summary uses text and image descriptions. Open the thread for the full answer, including images, tables and code.

Once connected, you can switch to another app. Android keeps the Bluetooth service active while voice conversation is enabled. Only the physical talk button can start a recording in the background. Microphone and speaker tests stop when you leave the settings page.

Starting another recording, disconnecting, or choosing **Stop sending transcripts** cancels pending playback. A task already sent to the desktop keeps running. If Android stops the app, reopen it to resume automatic reconnection.

## Send a recording

Turn on **Settings → Voice → Raw audio** on this device to record a message for a model that accepts audio. Press **Send** while recording to stop and send in one step. To review the recording first, press **Stop**. You can remove it or keep typing. When you send, your text and recording go together in one message. The recording skips transcription and transcript cleanup. Once sent, it stays in the thread for playback.

Dictation is the default. It still applies to other editors and models that don’t advertise audio support. You can also attach an existing `.wav` or `.m4a` file.

- With a ChatGPT sharing connection, Codex uses dictation even when **Raw audio** is on. With a Codex CLI connection, you can send recordings to models that support audio.
- [Antigravity](./providers-antigravity.md#skills-and-attachments) supports WAV and other audio formats up to 20 MiB per file.
- [ACP Registry and local ACP agents](./providers-acp.md) that advertise audio prompts receive up to 10 MiB of WAV audio per message. If FFmpeg is available on the host, T3 Code can convert AAC recordings in M4A files to WAV within that limit. Other files remain available by path.

## Choose where audio goes

These destinations apply to dictation. With **Raw audio**, the recording can upload to the thread’s environment as soon as it’s attached. The agent receives it when you send the message.

- **Web and desktop**: When T3 Code runs on the computer you are using (the desktop app, or a browser on `localhost`), the first microphone press picks that computer, downloads its speech model once, and keeps your audio there. Anywhere else, dictation waits until you choose a destination in **Settings → Voice → Transcribe with**, which is also where you change it:
  - **On this Mac (Apple Speech)** (macOS 26+ desktop): Transcribes locally on your Mac (silence filtering and filler removal unavailable; dictionary applies only with cleanup enabled).
  - **A connected environment**: Sends audio over your authenticated connection to transcribe locally on that host and discards the audio. Never silently fails over to another host.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, OpenRouter, ElevenLabs)**: Configure an API key (or [secret reference](./secrets.md)) on an environment to forward recordings to that provider. For OpenRouter you can choose **Sign in with OpenRouter** instead of pasting a key. Dictation starts on a default OpenRouter model; each user can pick another from its live STT catalog in **Settings → Voice**, and T3 Code requests zero data retention.
- **Mobile (iOS and Android)**: Transcribes on-device by default (iOS 26+ or Android 12+ with compatible Google speech services; first use may download a speech model, then works offline). To transcribe on a paired environment or cloud provider instead, configure **Settings → Voice → Transcribe on**. Keep T3 Code open while dictating on Android.

When a client sends an M4A recording for local transcription, the host needs FFmpeg on its PATH to decode it. Cloud dictation can forward M4A without FFmpeg.

## Where settings live

To hide the microphone and disable the shortcut, open **Settings → Voice**. On web and desktop, set **Transcribe with** to **Off** and turn off **Raw audio**. If you leave **Raw audio** on, you can still record for supported models. On mobile, turning off **Enable dictation** disables both modes. Read aloud stays available.

**Settings → Voice** shows what most people change: **Transcribe with**, the model in use (with a **Download** button if it isn't on disk yet), **Language**, **Your dictionary**, **Clean up transcripts**, and **Raw audio** (off by default). Everything else is under **Advanced**: Microphone, Recognition, Models, the project dictionary, and cleanup options. Settings search opens **Advanced** for you.

## Set up a local transcription model

The **Model** line downloads the selected model. To pick another, open **Advanced → Models**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced → Recognition**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (transcribes while you record so the text is ready sooner; turn it off if your machine falls behind).
- **Unload now** in **Advanced → Recognition** (on mobile, **Settings → Voice → Advanced → Model memory**) frees the loaded model from memory while the engine is idle. The model stays downloaded and selected. Hovering over or focusing the microphone, or returning to a mobile composer, can load it again before you record. Choose **Immediately** to skip automatic preloading.

## Dictate and shortcuts

- You can keep typing, paste text, or mention files in the chat composer while you dictate. Cancelling dictation keeps your edits.
- Press the microphone button or `mod+shift+d` to start (`Esc` discards; max recording length: **5 minutes**). While you record, the microphone becomes **Stop**: press it or the shortcut again to put the transcript in your draft without sending.
- Configure tap vs. hold behavior in **Settings → Voice → Advanced → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice** (device-level) or scoped to a project/environment under **Advanced → Dictionary** (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices—T3 Code uses the first connected device in the list. On web and desktop the list is in **Settings → Voice → Advanced → Microphone**; on mobile it is in **Settings → Voice**.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
