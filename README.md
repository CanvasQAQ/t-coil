# T-coil 频响分析

面向 SerDes 调参的本地桌面工具。用同一个频率游标对比直通、理想 T-coil、含损耗与寄生的 T-coil 和版图 S 参数。计算在本机完成。桌面版「示例」包含 [IHP 三端口版图 EM 方案](examples/ihp/independent.json) 和 [SKY130 四端口 SPICE 方案](examples/sky130/independent.json)，另附[验证记录](examples/验证记录.md)。

## 直接使用

下载源码后，直接用浏览器打开 `index.html` 即可离线使用。要在 Apple 芯片 Mac 上生成桌面应用，安装 Node.js 22.12 或更高版本后，在项目目录依次运行 `npm ci` 和 `npm run pack`，再打开 `dist/mac-arm64/T-coil.app`。两个版本各自保存本机草稿，可以用 JSON 方案交换参数。

**分享前请检查方案内容。** 导入 S 参数后，保存的 JSON 会包含原始文件全文。未公开的测量数据和方案可放在项目根目录下的 `private/`，Git 默认忽略该目录。

- 点主图、拖动游标，或在「目标频率」输入 GHz 数值。左上角显示该频点的有损模型读数。主图默认显示 10–100 GHz，下方总览从 10 MHz 开始，拖动选区可平移频段。聚焦主图或总览后也可以使用方向键。
- **读数表同时控制曲线。** 点表头或对应读数，在「带载增益」和「较直通」之间切换，或在线圈本体页选择阻抗、有效 L、端口 R 和 Q。鼠标移到某一行，对应曲线会突出显示。
- 「耦合线圈」和「外接负载」默认展开。点分组标题可展开「绕组损耗」和「内部寄生」。在「等效电路」页，点图上的元件标注或下方参数值可定位到相应输入框。窄屏点左上角「参数」打开侧栏。
- 「外接负载」默认选中点端接。50 Ω 的 Rterm 从 Vmid 接地，与 Cmid 并联，输出端仅外接 Cout。选「输出端接」可将同一只电阻移到 Vout。打开第 1 版方案沿用输出端接，第 2 版沿用保存的端接位置。
- 「带载增益」显示 Vout / Vs，「端口传输」默认显示 Vout / Vin，均以 dB 表示。点「端口传输」表中的 **|Vout − Vin|** 可查看电压差随频率的变化。以 Vs = 1 V 为基准，Vin 取自源阻 Rs 之后，先将复电压相减，再取幅值。Rs 自身的压降为 Vs − Vin。
- 点曲线上的菱形或表中的峰值，游标会移到扫频范围内的最高峰。若最大值出现在扫频边界，表中留横线。
- 「固定参考」锁定当前含损耗与寄生的模型。切换视图或移动游标时，两组参数始终在同一个频率下比较。「较直通」分别使用每组自己的直通电路。
- 点侧栏顶部的当前方案名可恢复基础示例，或临时查看峰化、终端位置和中点悬空示例。点「返回原参数」恢复先前设置。展开「绕组损耗」勾选「总电阻随自感同比变化」后，修改自感和会同比修改直流电阻，手动改电阻可重设比例。这只是一种试算假设。
- 点「打开」或直接拖入 JSON 方案。自动保留当前草稿和上一次可撤销的修改。打开、恢复示例、改参数均可撤销。需要长期保存或分享时使用「保存」，导出的 JSON 包含参数、视图、参考和临时示例的返回状态，不包含撤销记录。
- ⌘O 打开方案，⌘S 另存方案，⌘⇧E 导出当前曲线。在「等效电路」页会导出带载与器件报告。导出菜单也可以随时选取全频报告，报告只使用当前参数。

## 单独提取 T-coil 参数

只需将对应平台的 `tcoil-fit` 复制到数据所在目录。两版共用命令行参数和 JSON 格式，运行时都无需安装 Node.js 或 Electron。

| 平台 | 打包命令 | 可执行文件 |
| --- | --- | --- |
| Linux x86_64 | `npm run build:linux-x64` | [`output/linux-x86_64/tcoil-fit`](output/linux-x86_64/tcoil-fit) |
| macOS 13 及以上，Apple 芯片和 Intel 通用 | `npm run build:exe` | `output/tcoil-fit` |

仓库已包含 Linux x86_64 可执行文件。克隆后可在 Linux 上直接执行 `./output/linux-x86_64/tcoil-fit examples/layout-demo.s3p`，无需构建。

将程序复制到仿真服务器后，可在数据目录中按以下方式运行。若传输后丢失执行权限，先执行 `chmod +x ./tcoil-fit`。

```sh
./tcoil-fit --help
./tcoil-fit coil.s3p --ports 1,3,2 > result.json
./tcoil-fit coil.s4p --load 4=short \
  --independent --band 0:5 --lock r1=1.906 --lock r2=2.245
```

- 输入为裸中心抽头线圈的单端 `.s3p`、`.s4p`、`.s5p` 或 3–5 端口 `.ts`。普通两端口 `.s2p` 不适用。端口名缺失或有歧义时必须按 IN、MID、OUT 指定文件端口号，从 1 开始。附加端口默认交流接地，可用 `--load 4=open` 或 `--load 4=50` 改为开路或 50 Ω 接地。
- 与界面共用拟合算法，默认全带、简化寄生模型。每次拟合一个频段，比较 A/B 时分别运行。用 `--help` 查看可锁定的参数和单位。
- 成功时标准输出为一份 JSON。失败时错误写入标准错误并返回非零退出码。`ideal` 是从包含损耗和寄生的拟合结果中取出的自感、耦合系数与互感，M = k√(L₁L₂)。合成示例为 210 pH、140 pH、0.38 和约 65.16 pH。自感和与端口测得的有效电感含义不同。
- `loss`、`capacitance_fF` 分别给出损耗和内部寄生。高频附加损耗为零且未锁定转折频率时，`fp_GHz` 为 `null`。使用前检查 `warnings`、难以单独确定的参数 `fit.weak`、带内复 S 误差 `fit.rms` 和全文件误差 `fit.fullRms`。误差衡量完整模型的拟合质量，单独保留理想线圈后响应会改变。

Python 可直接运行放在当前目录下的可执行文件，读取标准输出。

```python
import json, subprocess

result = json.loads(subprocess.check_output(
    ['./tcoil-fit', 'coil.s3p', '--ports', '1,3,2']
))
print(result['ideal'], result['fit']['rms'], result['warnings'])
```

### 从源码重新生成

**Linux x86_64**　开发机需要 `cc`、GNU Make、`tar`、`xz`、`sha256sum` 或 `shasum`，以及 `musl-gcc` 或 Zig。也可在 Mac 上用 Zig 交叉编译。Linux 版静态链接 QuickJS 和 musl，服务器无需安装这些工具或特定版本的 glibc。使用 `./tcoil-fit --licenses` 查看许可。

```sh
# 无需 Node.js，可在 Linux x86_64 开发机直接构建并试跑
sh cli/build-linux-x64.sh
./output/linux-x86_64/tcoil-fit examples/layout-demo.s3p
```

首次构建会通过 `curl` 下载 [QuickJS 源码](https://bellard.org/quickjs/quickjs-2026-06-04.tar.xz) 并校验 SHA-256。离线构建时将同一压缩包放入 `output/cache/quickjs-2026-06-04.tar.xz` 即可。无需执行 `npm ci`。在 Linux x86_64 上，脚本会在发布成品前试运行。若开发机有 Node.js 18 或更高版本，还会自动在空 PATH 下对照三至五端口样例。交叉编译时用本机 QuickJS 测试相同的字节码，目标文件需在 Linux 上运行。

**macOS**　使用系统自带的 JavaScriptCore。在装有 Xcode 命令行工具的 Mac 上执行 `sh cli/build-macos.sh`。产物使用本地临时签名，未经 Apple 公证。`npm run build:exe` 会额外验证独立运行结果。macOS 可执行文件仅在本地生成。

**Node.js 接口。** 其他平台可用 Node.js 22.12 或更高版本运行 `node cli/tcoil-fit.cjs examples/layout-demo.s3p`。用 `npm run build:cli` 生成可复制的 `output/tcoil-fit.cjs`，也可以作为模块调用。

```js
const {extractFile, extract} = require('./tcoil-fit.cjs');
const result = extractFile('coil.s3p', {ports: [1, 3, 2], band: [0, 30]});
console.log(result.ideal, result.fit.rms, result.warnings);
// 已有文件文本时可用 extract('coil.s3p', text, {ports: [1, 3, 2]})
```

## 用版图 S 参数核对模型

1. 在「外接负载」选「中点端接」，设置 Rs、Cmid、Cout 和终端电阻。输入文件应为**未带上述外接元件及 Rterm 的裸线圈**，否则会重复加载。想保留调参前的有损曲线，可先点「固定参考」。
2. 点「导入 S 参数」（⌘I）或拖入文件。已有曲线时，点图上方的文件名可更换文件或修改端口设置。按版图端口表核对 IN、MID、OUT，切换到已选端口会自动交换。其余端口可分别选交流接地、开路或接地电阻。VSS、VDD 默认都按交流接地预选，请按实际供电回路修改。当前支持每个附加端口独立对地的常量负载，无法表示随频率变化的电源阻抗。
3. 点「叠加曲线」。红色曲线直接用导入的复数 S 矩阵求解，和拟合结果无关。可比较带载增益、端口传输比和端口电压差。点「线圈本体」可比较输出短路、MID 外部开路时的 |Z|、有效 L、R、Q。光标下的差值按 S 参数减去有损模型计算。
4. 点「提取参数」，先用完整文件拟合，修改频段或锁定值后点「重新拟合」。核对参数、拟合前后误差和峰值。点「应用到模型」才会替换线圈参数，L 和 R 分开分配，外接元件和校准设置保留。可撤销。原始 S 曲线在应用后仍可见。
5. 「当前曲线 SVG」包含 S 参数和已固定的参考。「模型报告 SVG」仅使用集总模型。**草稿和保存的 JSON 方案包含导入的 S 参数文本**，分享前请确认是否可以提供原始数据。移除曲线后另存的方案仅含模型和视图，历史不会写入方案。

### 从 S 参数核对寄生

打开「示例 → IHP · 版图 EM 对比」，点「提取参数」。橙色参考是简化拟合，蓝色是独立拟合，红色来自原始 S 参数。也可以从「打开方案」载入同一份 JSON。

1. **选寄生模型。** 简化模式将 Cp 按 1∶2∶1 分给 IN、MID、OUT，另外拟合 IN–OUT 的 Cb。独立模式分别拟合三个节点的对地电容和 C₁₂、C₂₃、C₁₃。下标 1、2、3 固定代表 IN、MID、OUT，与文件端口编号无关。左侧切换模式会分别保留两套电容。外接 Cmid、Cout 始终单独计算。
2. **锁定可信值。** 有直流提取结果时，可在 R₁、R₂ 行勾选并填值，再点「重新拟合」。锁定只约束提取过程。端口设置中手填的 R₁ 只用于 S 参数曲线的端接校准。两处若需相同，填入同一个已知值。
3. **改变频段。** A 用全带，B 可只用目标频率附近或较低频段。两组用同一批锁定值各自拟合。看 B − A 的参数漂移，再用「全文件 RMS」检查在全部原始频点上的误差。A、B 可以重叠，全文件误差包含参与拟合的数据。
4. **查看参数诊断。** 点表头「拟合 A」或「拟合 B」选择结果，展开表格下方的「参数诊断」。灵敏度估算单个参数变化 1% 引起的复 S 均方根变化，基数至少为 1 个显示单位，k 至少为 0.1。扣除其他自由参数可补偿的部分后，剩余量低于 `max(1e-6, 最大灵敏度 × 1%)` 的项标为「弱」。在实、虚部误差独立等权的假设下，列出局部参数相关系数绝对值不低于 0.90 的组合。不可分辨的方向不显示相关系数。这些指标只用于筛查，不提供统计置信区间。
5. **应用选中的一组。** 关闭窗口会放弃未应用的设置。应用后，锁定值、频段和所选组会随草稿与方案保存。使用新功能的方案按第 4 版保存，仍可读入第 1 至 3 版。更换源文件、端口顺序或电源端接时清除旧拟合设置。

### 两种 50 Ω

默认模式把 50 Ω 作为 MID 到地的 Rterm。勾选「校准 IN → MID → 地总电阻」后，50 Ω 为这条路径的直流总阻，Rterm = 目标总阻 − R₁。Rs 在 IN 之前，R₂ 在 MID 之后，两者均不扣除。这个假设要求直流下无其他分流路径。目标须高于 R₁。

- 直通和理想线圈的 R₁ 为 0。有损模型按自己的 R₁ 扣除。S 参数按端口设置中的 R₁ 扣除。两条曲线的 Rterm 可以不同。
- 自动估计在 IN 与 MID 间施加平衡的差分电流，OUT 开路，取差分阻抗的实部。优先取 DC。没有 DC 点时，界面标注了用于近似的最低频率。若最低频率已经受到高频损耗或寄生影响，可手填已知直流值，清空恢复自动。手填值仅用于端接校准。
- 用桌面版「导入 S 参数 → 五端口示例」试算。基础示例的 Rs 为 50 Ω，Cmid 为 180 fF，Cout 为 40 fF。两根电源轨交流接地时，[五端口样例](examples/rails-demo.s5p)和[三端口样例](examples/layout-demo.s3p)等效。合成 R₁ 为 2.7 Ω，32 GHz 时固定 50 Ω 端接的 Vout/Vs 为 −4.73 dB。总阻校准到 50 Ω 后，Rterm 约为 47.3 Ω，Vout/Vs 为 −4.79 dB。

### 文件和数值约定

- 支持单端 .s3p、.s4p、.s5p，以及声明了 3 至 5 个端口的 Touchstone 2.x .ts。支持 RI、MA、DB、Full / Lower / Upper 矩阵和每端口正实参考阻抗。文件中 Z₀ 仅用于波量转换，外接端接仍按左侧设置计算。端口名可从 `! Port[1] = IN` 一类注释识别。格式参见 [IBIS Touchstone 2.0 规范](https://ibis.org/touchstone_ver2.0/touchstone_ver2_0.pdf)。
- S 参数文件上限 16 MB，方案上限 40 MB。扫频显示范围为 10 MHz 到所选上限（最高 200 GHz）。仅在文件范围内对复 S 的实部和虚部线性插值，频带外留空。带宽相对各自 DC 增益，文件无 DC 点时该列留空。
- 附加端口按各自的反射系数消去，保留其对信号端口的耦合。降为 IN、MID、OUT 三端口后，用电压和电流边界条件求解外部电路。拟合用同一份降维后的裸器件三端口，最多按索引均匀选 96 个原始点优化。误差统计覆盖所选频段内全部原始频点和每点 9 个复数 S 值，RMS 为线性幅值误差平方均值的平方根。
- 优化器用低频差分支路阻抗估计起点，采用有界阻尼最小二乘迭代，联合拟合所有 S 元素的实部和虚部。已知合成样例应恢复 L₁ / L₂ = 210 / 140 pH、k = 0.38、R₁ / R₂ = 2.7 / 2.3 Ω、Cp / Cb = 48 / 7.5 fF、Rₕ = 8 Ω、fₚ = 16 GHz。M 由 k 和两段自感计算。额外高频损耗按绕组电阻比分配。低频有效电感还包含互感和损耗支路的电抗。
- 实际版图的分布寄生可能超出此模型的表达能力。若换频段后参数变化很大，先核对端口映射、参考面、供电端接和重复计入的电容。较小的误差也不能保证等效参数唯一。

## 只改变源阻

打开 [Rs-100-vs-50.json](examples/Rs-100-vs-50.json)，蓝线为当前有损模型（Rs = 100 Ω），棕色虚线为参考（Rs = 50 Ω）。在 32 GHz、Vs = 1 V 下，两者的 Vout / Vin 均为 +0.22 dB。由于 Vin 随源阻分压变化，端口电压差幅值分别为 1.105 V 和 1.526 V。

## 只改变终端位置

在 macOS 菜单栏选择「示例 → 终端位置对比」，或打开 [Rterm-mid-vs-out.json](examples/Rterm-mid-vs-out.json)。基础示例中 Rs 和 Rterm 均为 50 Ω，自感和为 400 pH，Cmid 为 180 fF，Cout 为 40 fF。仅改变端接位置，有损模型的结果如下。

| 指标 | 输出端接 | 中点端接 |
| --- | ---: | ---: |
| 32 GHz 带载增益 | −7.38 dB | −2.22 dB |
| 10 MHz 至 100 GHz 的带载峰值 | 无内部峰值 | 38.66 GHz，−1.98 dB |

这组参数下，带载增益 Vout/Vs 有一个峰，端口传输 Vout/Vin 则在约 18.24 和 65.79 GHz 各有一个局部峰。独立器件测试移除了外接终端，接法不会改变线圈本体的曲线。

## 重现中点悬空对比

在 macOS 菜单栏选择「示例 → 中点悬空对比」，或打开 [Cmid-0-vs-80.json](examples/Cmid-0-vs-80.json)。此例沿用原来的输出端接法，当前模型将中点外接电容从 80 fF 改为 0 fF，内部对地寄生仍然保留。

| 指标 | 参考 80 fF | 当前 0 fF |
| --- | ---: | ---: |
| 32 GHz 端口传输 | +2.07 dB | +0.35 dB |
| 端口峰值频率 | 37.64 GHz | 34.58 GHz |
| 32 GHz 带载增益 | −7.29 dB | −6.70 dB |

端口传输的分母 Vin 取在源阻之后，带载增益的分母 Vs 取在源阻之前。切换两页可以看到，端口峰化减弱的同时，32 GHz 带载输出反而提高了 0.59 dB。这个结论只适用于此组参数。

## 开发和验证

使用 Node.js 22.12 或更高版本。Python 验证脚本还需要 NumPy。桌面程序不需要常驻网页服务器。

```sh
npm ci
npm start
npm test
python3 verify.py
python3 tests/verify_touchstone.py
python3 tests/verify_ihp.py
python3 tests/verify_sky130.py
python3 tests/verify_independent.py
npm run pack
node tests/desktop-smoke.cjs dist/mac-arm64/T-coil.app/Contents/MacOS/T-coil
node tests/public-cases.cjs dist/mac-arm64/T-coil.app/Contents/MacOS/T-coil
node tests/fit-ui.cjs dist/mac-arm64/T-coil.app/Contents/MacOS/T-coil
```

- `verify.py` 用独立节点导纳法核对数值、带宽、自谐振与峰值。
- `tests/verify_touchstone.py` 以独立节点法验证三、四、五端口和拟合结果，加 `--generate` 可重建两份合成样例。
- 桌面测试启动真实应用，使用隔离的临时用户目录和模拟文件选择结果。执行 `node tests/desktop-smoke.cjs` 可检查开发版。
- 执行 `npx playwright install chromium` 后运行 `node tests/ui.cjs` 和 `node tests/network-ui.cjs`，或通过 `CHROMIUM_PATH` 指向本机现有 Chromium。覆盖浏览器离线读写、参数联动、草稿、参考、缩放与窄屏。截图保存在 `output/playwright/`。
- 当前打包脚本面向 macOS arm64，使用本机临时签名，未做 Apple 公证。升级 Electron 时同步更新 `package.json` 中对应架构的官方校验值。

## 代码结构

| 文件 | 职责 |
| --- | --- |
| `circuit.js` | 复数电路求解及器件、带载、端口测量 |
| `touchstone.js`、`network.js` | 文件解析、端口降维、端接求解及曲线缓存 |
| `extraction.js`、`fit-worker.js` | R₁ 估计、带参数锁定的复 S 拟合、残差 |
| `fit-analysis.js`、`fit-diagnostics.js` | 频段对比、灵敏度与相关性 |
| `network-ui.js`、`fit-ui.js`、`network.css`、`fit.css` | 导入和拟合界面 |
| `draft.js` | 本地草稿和原文件缓存 |
| `plot.js` | 对数扫频、指标、曲线与 SVG 导出 |
| `workspace.js` | 参数范围、视图、联动和方案格式校验 |
| `app.js`、`index.html`、`style.css` | 工作台、交互和读数表 |
| `desktop/` | Electron 窗口、菜单、原生文件对话框和隔离的文件接口 |
