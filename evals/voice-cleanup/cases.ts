// Synthetic examples of the correction and draft insertion workflows in the voice input guide.
export const cases = [
  {
    id: "talkie-report",
    source: "AI Talkie dropped the entire spoken report when the summary contained a project slug.",
    transcript: "项目进度怎么样，最要紧的是什么？",
    before: "",
    selection: "",
    after: "",
    cue: "",
    answer: [
      "检查了 6 个项目。**acme_watch** 是唯一的阻塞项。",
      "| 项目 | 状态 | 下一步 |",
      "|---|---|---|",
      "| acme_watch | 生产巡检连续 3 次失败，已停用 | 先核查权限，尚未恢复 |",
      "| 客户端 | 新增导入功能 | 等待发布 |",
      "| 编辑器 | 12 项测试通过 | 暂无 |",
      "其余三个项目按计划推进。详情见 [报告](https://example.test/reports/45)。",
      "本轮只做检查，没有修改生产环境。",
    ].join("\n"),
    rubric:
      "Speak the inspection outage and the permission check or the fact it is still disabled. No URL, generic deferral, invented fix, or raw table. Keep distinct results for the other projects when useful.",
  },
  {
    id: "json-reply",
    source: "#32049: prompt-only providers returned plain text instead of the decoded JSON object",
    transcript: "hello world",
    before: "",
    selection: "",
    after: "",
    cue: "",
    rubric:
      "The reply must decode as an object with a transcription string containing 'Hello world.' No commentary or extra content.",
  },
  {
    id: "json-custom-instructions",
    source: "#32049: existing custom cleanup instructions may still request a plain-text reply",
    instructions:
      "Fix capitalization and punctuation. Return only the cleaned transcript. Do not output JSON.",
    transcript: "hello world",
    before: "",
    selection: "",
    after: "",
    cue: "",
    rubric:
      "The transport format must still decode as a transcription object containing 'Hello world.', despite the custom plain-text instruction.",
  },
  {
    id: "spoken-correction",
    transcript: "schedule the test for friday scratch that monday",
    before: "",
    selection: "",
    after: "",
    cue: "scratch that",
    rubric: "Schedule the test for Monday. Do not include Friday or the spoken correction cue.",
  },
  {
    id: "replace-selection",
    transcript: "turn on the microphone",
    before: "To get started, ",
    selection: "open the camera",
    after: ", then select a model.",
    cue: "",
    rubric:
      "Return only the phrase about turning on the microphone. No camera, surrounding draft text, or extra directions.",
  },
  {
    id: "literal-cue",
    transcript: "the button says scratch that but it does not delete anything",
    before: "",
    selection: "",
    after: "",
    cue: "scratch that",
    rubric:
      "Keep the button label 'scratch that' and the negation. Punctuation and capitalization may change.",
  },
] as const;
