# 不限时语音输入性能调优（2027-01-01）

基线是本次调优开始时的 Git 未提交实现，包含尚未跟踪的 dictation.ts，不是 HEAD。已将实际参与基准的生产源码、SHA-256 和可执行基准分别冻结在 temp/voice-performance/before 与 after。原始测量、每轮结果和环境见 [after-comparison.json](../../temp/voice-performance/after-comparison.json)。

本次减少三个高频开销：普通录音与全局按住说话共用的 DictationController、连续监听的 ContinuousVoiceController 统一使用直接循环校验 PCM，仍逐样本拒绝 NaN、无穷及越界值；使用 Timeout.refresh() 延长同一采集看门狗，普通录音从准备阶段进入采集时仍切换时限；无待识别内容时跳过空队列调度与普通录音的空入队 await。

测试机为 AMD Ryzen 5 5600（12 个逻辑核心）、Windows 10.0.26300、Node v24.14.1。每种场景先预热 1,024 批；前后版本各运行 7 次，每次使用新进程，并交替执行顺序。下面为 elapsed 时间的中位数，最终测量没有并行运行本轮构建或测试。输入为 16 kHz、每批 2,560 个样本，按最快速度喂入控制器，音频时长表示等效采样量，不是实际等待时长。

| 主进程批处理场景 | 批次数 | 调优前累计耗时 | 调优后累计耗时 | 耗时下降 |
| --- | ---: | ---: | ---: | ---: |
| 普通录音：1 小时无语音判定 | 22,500 | 526.91 ms | 65.68 ms | 87.53% |
| 连续监听：1 小时无语音判定 | 22,500 | 510.81 ms | 62.49 ms | 87.77% |
| 连续监听：599.04 秒分段及投递 | 3,744 | 92.97 ms | 15.23 ms | 83.61% |

普通录音前后 7 轮耗时范围分别为 517.21–533.27 ms、64.64–67.24 ms；连续监听无语音场景分别为 504.83–518.21 ms、60.68–63.99 ms；分段场景分别为 92.06–96.19 ms、14.83–15.71 ms。对应进程 CPU 累计时间中位数分别为 564 → 78 ms、531 → 78 ms、94 → 15 ms；这是基准进程的 CPU 时间，不是整机 CPU 使用率。

async_hooks 分配计数单独运行，不参与上述耗时样本。仅统计开始收音后的处理阶段；启动时已创建的定时器不在下表范围内。

| 场景 | 新建定时器：前 → 后 | 新建 Promise：前 → 后 | Promise 下降 |
| --- | ---: | ---: | ---: |
| 普通录音，无语音判定 | 22,500 → 1 | 382,522 → 202,522 | 47.06% |
| 连续监听，无语音判定 | 22,500 → 0 | 315,020 → 202,520 | 35.71% |
| 连续监听，分段及投递 | 3,744 → 0 | 53,606 → 36,056 | 32.74% |

基准直接调用生产控制器，在 VAD、STT 和音频存储边界注入确定结果，以测量本次修改的主进程调度与校验开销。它不计原生模型推理、磁盘与 IPC 延迟、真实麦克风或整机帧率，不能将上表百分比解释为端到端识别提速。普通与全局入口共用的控制器已覆盖；基准没有模拟物理快捷键。

前后版本及所有轮次均自动核对 VAD 调用次数、音频写入与删除次数、识别次数、投递次数、待处理数、状态通知数和文字摘要。分段场景前后都是 117 次识别、117 次投递、1,291 次通知，最终积压为 0，完整转写摘要相同。既有 CPU profile 留在 temp/voice-performance/before/*.cpuprofile，主要开销集中于 batch 与逐样本校验。

复跑本次冻结版本：

```powershell
node scripts/voice/benchmark.ts after --reuse-bundle --compare-with before
```

重新构建当前实现并与冻结基线比较：

```powershell
node scripts/voice/benchmark.ts after --compare-with before
```

如需用同一份新测量脚本重建旧实现，明确指定冻结源码，避免覆盖基线：

```powershell
node scripts/voice/benchmark.ts before --source-root temp/voice-performance/before/source --build-only
node scripts/voice/benchmark.ts after --compare-with before
```

后续独立调优可先用新标签运行 `node scripts/voice/benchmark.ts next-before --build-only`，修改后运行 `node scripts/voice/benchmark.ts next-after --compare-with next-before`。临时目录不进入 Git；保留源码快照与 bundle 才能继续复现本次未提交版本。可通过 VOICE_BENCH_RUNS 设置 3–15 轮，默认 7 轮。

验证通过：pnpm typecheck；相关主进程、语音及退出生命周期 19 个文件、162 项测试；8 个相关 TypeScript 文件的 Biome 检查（保留用户原有两条模板字符串提示，无错误）；pnpm check:voice。集成覆盖真实 VAD、生产 AudioWorklet 与合成麦克风、超过 30 秒持续录音、尾批和尾句排空、全局入口恰好一次投递、撤权/取消及草稿隔离。本次没有测量真实 STT 模型的推理速度或识别质量，也没有执行 Windows 归档及实体麦克风/键盘矩阵。
