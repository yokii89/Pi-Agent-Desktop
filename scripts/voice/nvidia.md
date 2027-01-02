# Whisper small 可选 NVIDIA 加速

设置 → 语音输入中选择 `Whisper small · NVIDIA CUDA`，明确下载、安装完成后保存设置。原 Whisper small 使用 CPU，默认值不变。首次下载约 3.01 GB，模型、归档缓存和解压运行库合计约 5.60 GB；不要求用户安装 CUDA Toolkit，不增加 npm 依赖或基础安装包中的 GPU DLL。需要兼容的 NVIDIA 显卡驱动。当前实际验证型号为 RTX 4060 Ti 8 GB，其余型号和 Windows 干净机矩阵未验收。

下载清单：`src/main/voice/modelCatalog.ts` 的 FP32 Whisper small encoder/decoder/tokens 与 `cudaCatalog.ts` 的五个固定归档（sherpa 2.0.4 / ORT 1.28.2，CUDA 12.8 cuDART/cuBLAS/cuFFT，cuDNN 9.8）。归档和每个解压 DLL 均固定字节数与 SHA-256。`updateCatalog.ts` 维护模型清单；`updateCudaCatalog.ts <官方归档目录>` 验证本地已下载的官方归档后生成运行库清单并保留 NVIDIA 原始许可。不会在启动或识别时联网发现版本、下载运行库或回退云服务。

运行库只在明确安装时通过系统 tar.exe 按白名单解压，解压到临时目录，校验完成后提升。取消等待解压进程真正关闭，再清理白名单文件。卸载不递归删除未知用户文件。每个应用进程首次使用时重新校验安装文件，后续仅复用大小、mtime、ctime 均未变的校验结果；该首次磁盘校验时间单独记录，不能混入热推理性能。

GPU 和 CPU 共用正式 VoiceService / OfflineVoiceRuntime，但使用不同 utilityProcess。GPU 的 DLL 搜索路径仅含受管目录和 Windows System32；VAD 独立使用 CPU。N-API 适配器从应用已固定的 2.0.4 包复制并校验，五个识别调用对应上游 `non-streaming-asr.js`，没有修改原生二进制。切模型、取消、超时和 60 秒空闲均结束原进程。

Sherpa 在 CUDA 初始化失败时可能静默回退 CPU。宿主在解码音频前先请求初始化，消费有界原生日志，在 worker 同步输出的请求结束标记与 IPC 结果都收到后才确认成功。检测到初始化失败或静默回退时，先退出 GPU 进程，再用应用自带的 CPU 引擎加载同一份已校验 FP32 模型，无需额外下载；界面提示“本次已切换到 CPU 转写”。连续语音分段复用该 CPU 进程并去重提示，设置中的 NVIDIA 选项保持不变；进程释放后下次重新尝试 GPU。CPU FP32 回退可能明显慢于普通 int8 Whisper small。

正常 CUDA 会话中的少量 CPU 形状计算仍允许。取消、超时、缺失／修改运行库或模型的完整性错误、已经开始的推理失败不自动回退重试，已有转写文字保留。性能检查通过 `requireCuda` 显式禁止自动回退，避免把 CPU 结果记录为 GPU 性能。

## 本机实测（2027-01-02）

Windows x64，Ryzen 5 5600，RTX 4060 Ti 8 GB，识别引擎使用 2 个 CPU 线程。下表来自开发态正式 VoiceService / utilityProcess 的同轮测量：短句为 4.315 秒合成中文、预热后 5 轮中位数；长句为 20 秒合成中文、3 轮中位数。

| 配置 | 短句转写 | 20 秒长句转写 | 峰值专用显存 |
| --- | --- | --- | --- |
| CPU int8（默认） | 1.762 秒 | 9.818 秒 | 不适用 |
| NVIDIA FP32（产品可选项） | 0.445 秒 | 2.096 秒 | 2459 MiB |
| NVIDIA int8（仅开发比较） | 1.150 秒 | 4.389 秒 | 1409 MiB |

这一轮 GPU int8 收益明显低于 FP32，因此首版选择上游 FP32 导出。三种配置的两条合成音频输出一致，不代表真实语音质量相同。FP16 尚未验证兼容性、质量或性能，不作为产品选项。

新进程首次短句为 CPU 3.359 秒、GPU 4.234 秒，GPU 预热收益不等于首次使用收益；首次文件校验另计。FP32 GPU 进程峰值工作集约 1150 MiB、私有提交约 3561 MiB，专用显存另计，不能把工作集下降解释为总内存下降。机器负载、文件缓存、驱动与硬件会影响结果，不承诺固定加速倍数或其它显卡的结果。原始逐轮数据与文本位于 temp/voice-gpu-report/development/results.json。

同日 Windows 归档复测：CPU int8 短句／长句中位数为 1.633／8.515 秒，GPU FP32 为 0.414／1.918 秒，GPU int8 为 1.056／3.911 秒；FP32 峰值专用显存仍约 2459 MiB。归档与开发态均通过实际解压取消、CPU/GPU 切换、60 秒空闲释放、推理取消、运行库完整性错误、原生静默回退拒绝、初始化失败后独立 CPU 自动转写和显式改回 CPU 恢复。归档原始报告及 ASAR 哈希位于 temp/voice-gpu-report/packaged/results.json，产物为 temp/voice-gpu-fallback-verify-win/win-unpacked。

本轮 157 项语音相关 Vitest、TypeScript 主进程与界面类型检查、修改文件 Biome 和渲染生产构建通过。开发态 Chromium 界面回归通过中英文 CPU 回退提示、连续分段去重、卸载后取消订阅，以及普通麦克风、连续语音和按住说话的既有合成输入流程；报告为 temp/voice-report/development/result.txt。

## 复现

先使用既有 `prepareFixtures.ts` 准备 CPU Whisper small 与中文合成音频。将 `cudaCatalog.ts` 列出的官方五个归档和 GPU 模型 encoder/decoder 放入 `temp/voice-gpu-probe/`，文件名与清单一致。验证命令本身禁止下载，使用真实正式模块，临时档案与现有开发／安装版隔离。长音频为 20 秒、16 kHz 单声道 PCM16 WAV，使用 `--long <文件>` 指定。

```powershell
pnpm check:voice-gpu --long temp/whisper-small-benchmark-2027-01-02/long-20s.wav
pnpm build
pnpm exec electron-builder --win --x64 --dir --publish=never '--config.directories.output=temp/voice-gpu-verify-win'
node scripts/voice/gpuCheck.ts --packaged temp/voice-gpu-verify-win/win-unpacked --long temp/whisper-small-benchmark-2027-01-02/long-20s.wav
```

开发态与归档报告分别在 `temp/voice-gpu-report/development/`、`packaged/`：`results.json` 包含每轮识别时间、逐字文本、CPU 时间、独立首次校验和安装耗时；`memory-samples.json` 以 100 ms 采集语音进程工作集、私有提交；`gpu-memory.ndjson` 通过 Windows GPU Process Memory 按实际 STT PID 采集专用／共享显存，避免使用 WDDM 下返回 N/A 的 nvidia-smi 进程显存。对比短句预热后 5 轮中位数、20 秒长句 3 轮中位数，冷进程另记。CPU 为 int8、GPU 为上游 FP32，比较的是产品两种选择，不能据此推断纯硬件倍率或识别质量。

检查另覆盖实际取消安装和推理、CPU/GPU 切换退出、实际 60 秒空闲退出、缺失 GPU DLL 时的本地完整性错误与真实原生静默回退拒绝、初始化失败后的独立 CPU 回退与通知，以及明确改回 CPU 后恢复。还在开发 fixture 内以相同原始 int8 模型验证 CUDA 收益；这不增加用户可选模型。归档使用真实 EXE、ASAR 和解包原生模块，复制到仓库外含中文／空格的隔离目录；未运行 NSIS 安装、发布或修改用户语音设置。

语音切段行为保持不变：短停顿后分段识别，连续说话约 20 秒一个窗口；每段完成才追加文字。GPU 缩短识别时间，不提供逐 token 的原生流式 Whisper。合成语音、单机速度和独立流程不替代实体麦克风／快捷键联合验收、噪声口音或广泛硬件兼容性验证。
