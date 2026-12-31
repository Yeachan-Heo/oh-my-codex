# oh-my-codex (OMX)

<div dir="rtl">

<p align="center">
  <img src="https://yeachan-heo.github.io/oh-my-codex-website/omx-character-nobg.png" alt="شخصية oh-my-codex" width="280">
  <br>
  <em>ابدأ Codex بقوة أكبر، ثم دع OMX يضيف موجّهات (prompts) أفضل وسير عمل ومساعدة في بيئة التشغيل كلما كبر العمل.</em>
  <br><br>
  <strong>أعجبك OmX لكنك تراه أكثر مما تحتاج؟ <a href="https://github.com/Yeachan-Heo/gajae-code">جرب gajae-code</a>.</strong><br>
  <sub>احتفظ بمصادقة Codex OAuth عبر مسار مبني على SDK، أسرع وأرخص وأبسط وأقوى، لـ OpenClaw وHermes وGrokbot وغيرها من التكاملات.</sub>
</p>

[![npm version](https://img.shields.io/npm/v/oh-my-codex)](https://www.npmjs.com/package/oh-my-codex)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![Discord](https://img.shields.io/discord/1452487457085063218?color=5865F2&logo=discord&logoColor=white&label=Discord)](https://discord.gg/wSyUQYfhAw)

<p align="center">
 <a href="https://www.star-history.com/yeachan-heo/oh-my-codex">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=rank" /><img alt="Star History Rank" src="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=rank" /></picture> <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=trending" /><img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=trending" /></picture>
 </a>
</p>

**الموقع:** https://yeachan-heo.github.io/oh-my-codex-website/

**التوثيق:** [دليل البدء](../getting-started.html) · [الوكلاء](../agents.html) · [المهارات](../skills.html) · [التكاملات](../integrations.html) · [العرض التوضيحي](../../DEMO.md) · [دليل OpenClaw](../openclaw-integration.md)

**المجتمع:** [Discord](https://discord.gg/wSyUQYfhAw) — خادم مجتمع Gajae المشترك بين oh-my-codex و[gajae-code](https://github.com/Yeachan-Heo/gajae-code) والأدوات المرتبطة بهما.

## المشروع والحزمة الرسميان

المشروع الأصلي/الرسمي لـ OMX هو هذا المستودع، [`Yeachan-Heo/oh-my-codex`](https://github.com/Yeachan-Heo/oh-my-codex)، وحزمة npm الرسمية لهذا المشروع هي [`oh-my-codex`](https://www.npmjs.com/package/oh-my-codex). ثبّت هذا المشروع بالأمر `npm install -g oh-my-codex` (أو إلى جانب Codex CLI كما هو موضح أدناه).

المشاريع الخارجية أو النسخ المتفرعة (forks) التي تحمل أسماء مثل “OMX v2” ليست امتدادًا رسميًا لهذا المستودع ولا بديلًا عنه ولا خط إصدار له، ما لم يذكر هذا الملف (README) أو التوثيق ذلك صراحةً. وعند الشك، اعتمد على هذا المستودع وحزمة `oh-my-codex` بوصفهما مصدر التثبيت الرسمي.

OMX طبقة سير عمل فوق [OpenAI Codex CLI](https://github.com/openai/codex).

<table>
<tr>
<td><strong>🚨 تنبيه — الخيار الافتراضي الموصى به فقط: macOS أو Linux مع Codex CLI.</strong><br><br><strong>صُمّم OMX أساسًا لهذا المسار، ويُضبط له باستمرار.</strong><br><strong>نظام Windows الأصلي وتطبيق Codex ليسا التجربة الافتراضية، وقد يتعطلان أو يعملان بشكل غير متسق، ويحظيان حاليًا بدعم أقل.</strong></td>
</tr>
</table>

يُبقي OMX على Codex محركًا للتنفيذ، ويسهّل عليك:
- بدء جلسة Codex أقوى افتراضيًا
- اتباع سير عمل واحد متسق من توضيح المطلوب حتى الإنجاز
- استدعاء سير العمل الأساسي عبر <code dir="ltr">$plan</code> و<code dir="ltr">$ultragoal</code> و<code dir="ltr">$team</code> و<code dir="ltr">$code-review</code> و<code dir="ltr">$ultraqa</code>، كلٌّ منها مستقل، دون سلسلة ثابتة
- حفظ إرشادات المشروع والخطط والسجلات والحالة في <code dir="ltr">.omx/</code>

## المشرفون الرئيسيون

| الدور | الاسم | GitHub |
| --- | --- | --- |
| المؤسس والقائد | Yeachan Heo | [@Yeachan-Heo](https://github.com/Yeachan-Heo) |
| مشرف | Doyun Ha | [@HaD0Yun](https://github.com/HaD0Yun) |
| مشرف | Valeriy Pavlovich | [@iqdoctor](https://github.com/iqdoctor) |

## السفراء

| الاسم | GitHub |
| --- | --- |
| Sigrid Jin | [@sigridjineth](https://github.com/sigridjineth) |

## أبرز المتعاونين

| الاسم | GitHub |
| --- | --- |
| Doyun Ha | [@HaD0Yun](https://github.com/HaD0Yun) |
| Junho Yeo | [@junhoyeo](https://github.com/junhoyeo) |
| JiHongKim98 | [@JiHongKim98](https://github.com/JiHongKim98) |
| Lor | [@gobylor](https://github.com/gobylor) |
| HyunjunJeon | [@HyunjunJeon](https://github.com/HyunjunJeon) |

## المسار الافتراضي الموصى به

إن أردت تجربة OMX الافتراضية، فابدأ من هنا:

اختر طريقة تثبيت واحدة. إذا كان Codex CLI مثبتًا لديك مسبقًا (عبر Homebrew أو npm أو أي طريقة مدعومة أخرى):

```bash
codex --version
npm install -g oh-my-codex
```

وإذا لم يكن Codex CLI مثبتًا بعد وتريد أن يتولى npm إدارته:

```bash
npm install -g @openai/codex
npm install -g oh-my-codex
```

لا تشغّل الأمر المجمّع `npm install -g @openai/codex oh-my-codex` فوق ملف `codex` تنفيذي يملكه Homebrew مثل <code dir="ltr">/opt/homebrew/bin/codex</code>؛ فقد يفشل npm بالخطأ `EEXIST` حين يحاول <code dir="ltr">@openai/codex</code> إنشاء الملف التنفيذي نفسه. كل ما يحتاجه OMX أمر `codex` يعمل ومسجَّل الدخول فيه وموجود على `PATH`؛ ولا يشترط تثبيت Codex عبر npm.

عند صدور إصدار جديد فعلي من `oh-my-codex`، يطبع التثبيت العام عبر npm الآن تذكيرًا صريحًا بدل تشغيل الإعداد تلقائيًا. وحين تكون مستعدًا، شغّل أمر الإعداد المحدد النطاق أدناه، أو استخدم `omx update` ليتحقق من npm ثم يشغّل مسار تحديث الإعداد نفسه.

يتحقق OMX أيضًا من تحديثات npm عند التشغيل على فترات متباعدة، ويسألك قبل جدولة التحديث ليُطبَّق بعد انتهاء الجلسة الحالية. اضبط `OMX_AUTO_UPDATE=0` لتعطيل هذا التحقق عند التشغيل، أو `OMX_AUTO_UPDATE=defer` لجدولة التحديث المؤجل نفسه دون سؤال.
ويمكن لأدوات التشغيل التي تدير `CODEX_HOME` الخاص بها ضبط `OMX_DEFERRED_UPDATE_SETUP=external` لتطبيق تحديث الحزمة المؤجل دون تشغيل إعداد OMX فوق الملفات التي تديرها تلك الأدوات.

اختر نطاق الإعداد عن قصد:
- استخدم `omx setup --scope project --merge-agents` من داخل مشروع git الذي تريد أن يعمل عليه OMX، حين ينبغي أن يحتفظ ذلك المستودع بإرشادات `AGENTS.md` الدائمة.
- استخدم `omx setup --scope user` لإعداد Codex على مستوى المستخدم، حين لا تجهّز المجلد الحالي ليكون مشروع OMX.
- تجنّب تشغيل الإعداد بنطاق المشروع من مجلد واسع مثل مجلد المنزل أو مجلد تشغيل عام، ما لم يكن ذلك المجلد هو المشروع المقصود فعلًا. فملف `AGENTS.md` على مستوى المنزل يحوي غالبًا قواعد أمان وتوجيه عامة؛ لذا أبقِ إرشادات تشغيل OMX الخاصة بالمشروع في المستودع الفعلي.

### حفظ سياسة صريحة لدمج AGENTS

الخيارات `omx setup --merge-agents` و`omx setup --no-merge-agents` و`omx setup --clear-merge-agents-policy` هي وحدها ما يحدد السياسة؛ استخدمها بصيغتها المجردة (لا بصيغة <code dir="ltr">=value</code>). تكرار الخيار نفسه لا يضر، لكن الجمع بين خيار تعيين وخيار مسح يفشل قبل أن يغيّر الإعداد أي شيء. والتعيين الصريح يتقدّم على أي سياسة محفوظة. وعند نجاحه يسجّل `mergeAgents: true` أو `false` في الملف <code dir="ltr">./.omx/setup-scope.json</code> داخل جذر العمل الحالي، حتى لو كان نطاق الإعداد `user`؛ ولا يتحول أبدًا إلى تفضيل عام للمستخدم ولا ينتقل إلى جذر آخر. ثم يعيد `omx update` لاحقًا تطبيق السياسة الصالحة المطابقة في التحديثات الفورية والمؤجلة على السواء.

القيمة `true` تسلك فرع الدمج الموجود. أما `false` فتمنع ذلك الفرع فقط: فهي لا تَعِد بالإبقاء على الملف أو استبداله ولا بأي وضع أمان جديد، لذا يبقى السلوك الحالي كما هو في السؤال والتخطي والتحديث المُدار والإعداد الافتراضي للإضافة والفرض. وعند مراجعة بالنطاق نفسه تبقى السياسة قائمة بينما تتغير الإعدادات الأخرى غير المرتبطة بها. أما إعادة الضبط أو تغيير النطاق فيزيلان السياسة الموروثة، ما لم يعيّن تشغيل الإعداد نفسه `true` أو `false` صراحة؛ والمسح يزيل السياسة دائمًا ولا يمكن جمعه مع خيار تعيين. وتُتجاهَل بأمان أي بيانات محفوظة تالفة أو مجهولة أو غير منطقية القيمة أو من نطاق مختلف.

الخيار <code dir="ltr">--force</code> مستقل ومؤقت: لا يُسجَّل ولا يُعاد تطبيقه، ولا يتقدّم على سياسة دمج صريحة. ولا يحفظ الإعداد نية التعيين أو المسح الصريحة إلا دفعة واحدة بعد نجاح كل خطوات الإعداد، حتى حين تتخطى وسائل الحماية (للجلسات النشطة أو للروابط الرمزية للإضافة) كتابة `AGENTS.md` الحالي، كي يتمكن التحديث التالي من احترام السياسة المطلوبة. وهذا لا يجعل الدمج هو الافتراضي ولا يعيد نهج "الدمج افتراضيًا" المرفوض في #2892. أما إصدارات OMX الأقدم فتتجاهل هذا الحقل بأمان، لكنها قد تمحوه حين تعيد كتابة تفضيلات الإعداد التي تعرفها.


**ملاحظة عن تثبيت إضافة Codex:** يأتي هذا المستودع أيضًا ببنية إضافة (plugin) رسمية لـ Codex في `plugins/oh-my-codex`، مع بيانات السوق (marketplace) في <code dir="ltr">.agents/plugins/marketplace.json</code>. تضم هذه الإضافة نسخة مطابقة من المهارات (skills)، إضافة إلى بيانات مرافقة خاصة بالإضافة لخطّافات (hooks) دورة حياة Codex الرسمية، وخوادم توافق MCP الاختيارية، والتطبيقات. لكنها **ليست** بديلًا عن أداة `oh-my-codex` المثبّتة عموميًا (global) مع الإعداد المحدد النطاق: فالخطّافات الخاصة بالإضافة تشغّل أداة `omx` المثبتة، ووضعا الإعداد كلاهما يثبّتان عادةً ملفات TOML للوكلاء الأصليين يملكها الإعداد، لأجل التوجيه عبر `agent_type`. وفي أي من الوضعين، يعطّل `omx setup --disable-hooks` تسجيلات الخطّافات التي يملكها OMX وما يتصل بتفعيلها، ثم ينتهي قبل التثبيت المعتاد للملفات والتهيئة و`AGENTS.md` وHUD وإعداد الحالة. ويثبّت الوضع القديم (legacy) كذلك نسخًا من الموجّهات والمهارات. أما وضع الإضافة فيعتمد على اكتشاف الإضافة للمهارات المضمّنة، ويؤرشف أو يزيل نسخ الموجّهات القديمة التي يديرها OMX، ويحذف ملفات الوكلاء الأصليين المولَّدة القديمة أو غير القابلة للتثبيت. ويحافظ إعداد الإضافة دون <code dir="ltr">--force</code> على ملفات الأدوار التي كتبها المستخدم أو غير المعروف مصدرها، مع استثناء واحد: تعطيل الفريق (<code dir="ltr">--disable-team</code> أو <code dir="ltr">teamMode: "disabled"</code> المحفوظ) ينسخ `team-executor.toml` احتياطيًا ثم يزيله أيًّا كان مالكه. راجع [Plugin bundle SSOT](../plugin-bundle-ssot.md) لقواعد الملكية هذه. ويظل وضع الإضافة بحاجة إلى ملف `AGENTS.md` بنطاق دائم (<code dir="ltr">&#126;/.codex/AGENTS.md</code> لإعداد المستخدم أو <code dir="ltr">./AGENTS.md</code> لإعداد المشروع) بوصفه طبقة إرشادات التنسيق الدائمة؛ أما ملفات AGENTS الخاصة بالجلسة فتضيف فقط طبقات وقت التشغيل فوق تلك الإرشادات الدائمة، ولا تحل محلها.

بعد الإعداد، اتبع [جلسة أولى جيدة](#جلسة-أولى-جيدة) للتحقق من التثبيت وتشغيل OMX. ثم اعمل كالمعتاد داخل Codex:

<div dir="ltr">

```text
# هدف دائم ونقاط تحقق لمهمة طويلة:
/goal Create a safe authentication refactor plan, implement it, and verify login, logout, and refresh-token behavior.

$deep-interview "clarify the authentication change"
$ralplan "approve the auth plan and review tradeoffs"
$ultragoal "turn the approved plan into durable Codex goals"
```

</div>

ابدأ OMX بقوة، ووضّح المطلوب أولًا عند الحاجة، ووافق على الخطة، ثم استخدم <code dir="ltr">$ultragoal</code> غلافًا افتراضيًا دائمًا لإتمام العمل. ولا تستخدم <code dir="ltr">$team</code> داخل مسار التنفيذ هذا إلا حين تحتاج مهمة (story) بعينها في Ultragoal إلى عمل متوازٍ منسَّق.

## لمن صُمّم OMX

استخدم OMX إن كنت تحب Codex أصلًا وتريد بيئة تشغيل يومية أفضل حوله:
- سير عمل قياسي مبني على <code dir="ltr">$deep-interview</code> -> <code dir="ltr">$ralplan</code> -> <code dir="ltr">$ultragoal</code>
- حدود واضحة للبحث: استخدم <code dir="ltr">$best-practice-research</code> للبحث المعتاد عن الأدلة الرسمية أو من المصدر الأصلي قبل التخطيط، و<code dir="ltr">$autoresearch</code> لمخرجات بحث محدودة يحرسها مدقّق (<code dir="ltr">$deep-interview --autoresearch</code> لاستقبال المهمة، ثم <code dir="ltr">$autoresearch</code> بوضع التحقق المختار) في مهمات البحث، ثم مرّر أي نتائج بحث إلى <code dir="ltr">$ralplan</code> لصياغة التصميم المعماري
- تسليم دائم لأهداف متعددة عبر <code dir="ltr">$ultragoal</code> وملفات <code dir="ltr">.omx/ultragoal</code>، بوصفه مسار الإتمام الافتراضي بعد التخطيط
- أدوار متخصصة ومهارات مساندة حين تحتاجها المهمة
- إرشادات المشروع عبر ملفات `AGENTS.md` محددة النطاق
- حالة دائمة داخل <code dir="ltr">.omx/</code> للخطط والسجلات والذاكرة وتتبّع الأوضاع

أما إن أردت Codex مجردًا دون طبقة سير عمل إضافية، فالأرجح أنك لا تحتاج OMX.

## البدء السريع

### المتطلبات

- Node.js 20+
- Codex CLI مثبتًا، ومُتحقَّقًا منه بالأمر `codex --version`، ومسجَّل الدخول فيه (Homebrew وnpm كلاهما مناسب؛ لا تُعِد تثبيت <code dir="ltr">@openai/codex</code> عبر npm إن كان Homebrew يملك `codex` مسبقًا)
- مصادقة Codex مهيأة ومتاحة في الصدفة (shell) أو ملف التعريف (profile) نفسه الذي سيشغّل OMX
- `tmux` على macOS/Linux إن أردت بيئة تشغيل الفريق الدائمة الموصى بها
- `psmux` على Windows الأصلي فقط إن كنت تريد عن قصد مسار الفريق على Windows الأقل دعمًا

### جلسة أولى جيدة

بعد التثبيت و[الإعداد المحدد النطاق](#المسار-الافتراضي-الموصى-به)، شغّل هذه الفحوص من الصدفة (shell) ومجلد المشروع الذي ستشغّل منه OMX.

في إعداد نطاق المشروع، أزِل أي قيمة صريحة لـ `CODEX_HOME` من صدفة التشغيل قبل هذه الفحوص. فالأمر doctor يفحص مجلد <code dir="ltr">.codex</code> الخاص بالمشروع، بينما يحترم `omx exec` و`omx` أي قيمة غير فارغة تتجاوزه. وإن كنت تستخدم مجلدًا رئيسيًا مخصصًا عن قصد، [فافحص الملفات في ملف تعريف التشغيل ذاك](../troubleshooting.md#install-success-vs-real-execution-success).

```bash
omx doctor
codex login status
omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"
```

يكشف `omx doctor` ملفات OMX الناقصة والخطّافات والمتطلبات المسبقة لبيئة التشغيل. أما اختبار التشغيل الفعلي (smoke test) فيكشف مشكلات المصادقة وملف التعريف والمزوّد أو عنوان URL الأساسي، التي لا تظهر إلا حين يرسل Codex طلبًا حقيقيًا.

إن كانت جلسة OMX أخرى تملك جذر الحالة، فاستخدم [اختبار التشغيل المعزول](../troubleshooting.md#session-pointer-conflict-during-a-smoke-test). يحدد الخيار <code dir="ltr">-C</code> مجلد عمل Codex. ويختار OMX سياق التشغيل من مجلد عمل الصدفة، ويستخدم `OMX_ROOT` لاختيار جذر حالة منفصل.

شغّل OMX من المجلد الذي تحققت منه للتو:

```bash
omx
```

لإعداد نطاق المشروع في شجرة عمل (worktree) منفصلة، أنشئ شجرة العمل المستهدفة
أو ادخل إليها أولًا. شغّل إعداد المشروع والفحوص السابقة هناك، ثم شغّل `omx`
من شجرة العمل تلك. تبدأ شجرة عمل التشغيل الجديدة من ملفات Git المُودَعة (committed)،
لذا قد تغيب عنها ملفات الإعداد المحلية مثل `AGENTS.md` غير المُودَع في commit أو الملف المولَّد
<code dir="ltr">.codex/hooks.json</code>. راجع [Madmax وأمان التشغيل في شجرة عمل](#madmax-وأمان-التشغيل-في-شجرة-عمل)
لخيارات التشغيل الاختيارية.

### محادثات عادية متزامنة

يملك التشغيل العادي مؤشر جلسة واحدًا قابلًا للكتابة داخل `OMX_ROOT` المختار. لذلك يفشل تشغيل `omx` عادي ثانٍ من النسخة نفسها فشلًا آمنًا، بدل أن يتشارك ذلك الجذر أو يغيّره بصمت. امنح كل محادثة إضافية جذرًا صريحًا مختلفًا:

ويتبع `omx resume` قاعدة الملكية نفسها. فالمؤشرات التالفة أو غير المؤكدة أو التي يملكها مالك ما زال حيًّا تُحفَظ للتشخيص ويُرفض الاستئناف؛ أما المؤشر الذي ثبت أن مالكه انتهى فيُستعاد عبر مسار محدود لاستعادة مؤشر الجلسة (مع حفظ بياناته للتحقيق في الحجر) قبل متابعة الاستئناف.

```bash
omx
OMX_ROOT="$HOME/.omx/instances/second-conversation" omx
OMX_ROOT="$HOME/.omx/instances/third-conversation" omx
```

PowerShell:

```powershell
$env:OMX_ROOT = "$HOME/.omx/instances/second-conversation"
omx
```

موجّه الأوامر (Command Prompt):

```bat
set "OMX_ROOT=%USERPROFILE%\.omx\instances\second-conversation"
omx
```

الجذور التي يحددها المستخدم تؤخذ حرفيًا: فالتشغيل مرتين بقيمة `OMX_ROOT` الصريحة نفسها يبقى تعارض ملكية مُنهيًا للتشغيل. ولكل نسخة منفصلة من المستودع جذرها الافتراضي الخاص، بينما يحافظ <code dir="ltr">--worktree</code> و<code dir="ltr">--madmax</code> على سلوك العزل الحالي.

لتفعيل الحالة المعزولة للمحادثات التفاعلية الجديدة مرة واحدة، حدّد مجلدًا أبًا في <code dir="ltr">&#126;/.omx/config.toml</code> (ويتقدّم عليه <code dir="ltr">.omx/config.toml</code> أو `omx.toml` الخاص بالمشروع إن وُجد):

```toml
[omx.stateIsolation]
parent = "~/.omx/instances"
```

بعدها تُنشئ كل محادثة `omx` أو `omx launch` جديدة مجلدًا فرعيًا جديدًا مثل <code dir="ltr">&#126;/.omx/instances/omx-AbCdEf</code>، وتطبع الجذر المختار على stderr. تُحفَظ الحالة داخل المجلد <code dir="ltr">.omx/state</code> في ذلك الجذر؛ افحصها بالأمر `OMX_ROOT=<root> omx status`، واحذف المجلد الفرعي بعد أن تنتهي كل عمليات OMX التي تستخدمه. وتبقى قيم `OMX_ROOT`/`OMX_STATE_ROOT` الصريحة حرفية (بما في ذلك التعارضات)، بينما لا يُعاد توجيه `omx resume` ولا الجلسات المتداخلة ولا التشغيل في شجرة عمل أو بوضع Madmax.

### Madmax وأمان التشغيل في شجرة عمل

الخيار <code dir="ltr">--madmax</code> اختصار في OMX لخيار Codex
<code dir="ltr">--dangerously-bypass-approvals-and-sandbox</code>. فهو يزيل ضوابط الموافقة وصندوق العزل (sandbox)
المعتادة، لذا لا تستخدمه إلا في مستودعات وبيئات موثوقة.
و<code dir="ltr">--high</code> و<code dir="ltr">--xhigh</code> اختصاران لـ <code dir="ltr">-c model_reasoning_effort="high|xhigh"</code>؛ والجلسة القوية المعتادة هي `omx --madmax --xhigh` (أو `omx --worktree=feat/task --madmax --xhigh` من داخل مشروع git).

حين تستخدم <code dir="ltr">--madmax</code> من مستودع git، فضّل التشغيل في شجرة عمل
بدل العمل مباشرة في النسخة الحالية. ولإعداد نطاق المشروع، جهّز شجرة العمل
المستهدفة وتحقق منها كما في [جلسة أولى جيدة](#جلسة-أولى-جيدة).
وللعمل المتكرر أو المتزامن مع إعداد نطاق المستخدم، استخدم شجرة عمل مسمّاة:

```bash
omx --worktree=feature/auth --madmax --xhigh
```

إن كنت خارج مستودع git، فاحذف <code dir="ltr">--worktree</code>؛ فالتشغيل في شجرة عمل
يتطلب Git.

ولجلسات <code dir="ltr">--madmax</code> المتزامنة، **لا** تشغّلها كلها في المجلد
نفسه. امنح كل جلسة شجرة عمل مسمّاة خاصة بها:

```bash
omx --worktree=feature/auth --madmax --xhigh
omx --worktree=fix/flaky-tests --madmax --xhigh
```

الخيار <code dir="ltr">--worktree</code> / <code dir="ltr">-w</code> دون اسم يُنشئ أو يعيد استخدام شجرة عمل تشغيل منفصلة (detached) في
<code dir="ltr">../&lt;repo&gt;.omx-worktrees/launch-detached</code>. أما <code dir="ltr">--worktree=&lt;name&gt;</code>
أو <code dir="ltr">--worktree &lt;name&gt;</code> أو <code dir="ltr">-w &lt;name&gt;</code> فيُنشئ أو يعيد استخدام شجرة عمل تشغيل مسمّاة
داخل <code dir="ltr">../&lt;repo&gt;.omx-worktrees/</code> ويتحول إلى فرع بذلك الاسم. يستهلك OMX
خيار شجرة العمل قبل بدء Codex؛ ولا يمرّره إلى Codex نفسه.
تعامل مع الصيغة المنفصلة غير المسمّاة على أنها وسيلة لمرة واحدة: إن تقدّمت النسخة المصدر
بعد إنشاء شجرة العمل تلك، فقد يفشل تشغيل لاحق غير مسمّى بالخطأ
`worktree_target_mismatch`، لأن `launch-detached` ما زال يشير إلى HEAD
القديم. استخدم شجرة عمل مسمّاة للعمل المتكرر، أو احذف شجرة العمل المنفصلة
القديمة قبل إعادة المحاولة.
وإن كانت شجرة عمل التشغيل المستهدفة تحوي تغييرات غير مُودَعة، فسيحذّرك OMX ويشغّلها كما هي، لذا
نظّفها أو احفظ تعديلاتها في commit أو stash قبل الاعتماد عليها للعزل.

أما في `omx team`، فالعمّال (workers) يستخدمون أشجار عمل مخصصة لهم تلقائيًا
افتراضيًا؛ والخيار <code dir="ltr">--worktree</code> مع `omx team` ليس إلا تجاوزًا للتوافق مع السلوك القديم.

تتلقى الأدوات التي تعي المستودع السياق القياسي نفسه في بيئات التشغيل الثلاث: التشغيل العادي وعامل الفريق وautoresearch: `OMX_REPO_ROOT` و`OMX_WORKTREE_ROOT` و`OMX_GIT_COMMON_DIR` و`OMX_WORKTREE_SCOPE` و`OMX_CODEGRAPH_MODE` و`OMX_CODEGRAPH_PROJECT_PATH`. القيمة `OMX_CODEGRAPH_MODE=auto` تفضّل <code dir="ltr">.codegraph/codegraph.db</code> المحلي في شجرة العمل، ثم <code dir="ltr">.codegraph/codegraph.db</code> على مستوى القائد أو المستودع، وإلا فتصبح `off`. وتُحترم القيم الصريحة `shared` و`local` و`off`. لا يثبّت OMX أداة CodeGraph، ولا يفهرس أشجار العمل تلقائيًا، ولا ينسخ <code dir="ltr">.codegraph</code> أو ينشئ له رابطًا رمزيًا؛ فالفهارس المشتركة من القائد مفيدة للتنقل الأساسي، لكنها لا تطابق الفرع بدقة في التغييرات الموجودة في شجرة العمل وحدها.

إن أردت تشغيلًا لمرة واحدة دون إدارة OMX لـ tmux/HUD، فاستخدم <code dir="ltr">--direct</code>:

```bash
omx --direct --yolo
```

ولتفضيل دائم في الصدفة أو ملف التعريف، اضبط سياسة عبر متغير بيئة:

```bash
OMX_LAUNCH_POLICY=direct omx --yolo
```

وللعودة إلى السلوك التلقائي الافتراضي:

```bash
unset OMX_LAUNCH_POLICY
```

خيارات السياسة في سطر الأوامر تتقدّم على متغير البيئة، ويفوز آخر خيار سياسة قبل
<code dir="ltr">--</code>:

```bash
OMX_LAUNCH_POLICY=direct omx --tmux --yolo
```

استخدم `OMX_LAUNCH_POLICY=direct|tmux|detached-tmux|auto`. هذه النسخة تضيف فقط
خيارات سطر الأوامر ومتغير البيئة؛ ولا تضيف عن قصد إعدادًا في ملف التهيئة.
وإن شغّلت <code dir="ltr">--direct</code> من داخل جزء (pane) قائم في tmux، فلن ينشئ OMX تقسيمات HUD،
ولن يفعّل وضع الفأرة، ولن يغلّف معالجة المفاتيح الموسّعة، لكن العملية
تظل تعمل داخل جزء الطرفية المفتوح ذاك.

ثم جرّب سير العمل الأساسي:

<div dir="ltr">

```text
# مثال قابل للنسخ واللصق لهدف دائم:
/goal Ship the checkout bug fix with a durable objective, checkpoints for reproduction, implementation, regression tests, and final verification.

$plan "approve the checkout bug-fix plan and review tradeoffs"
$ultragoal "execute the approved checkout fix with checkpoint evidence"
```

</div>

استخدم <code dir="ltr">$team</code> حين تحتاج مهمة نشطة في Ultragoal إلى عمل متوازٍ منسَّق.

### <code dir="ltr">/goal</code> واختيار المهارات

ابدأ جلسة قوية معتادة بالأمر `omx --madmax --xhigh` (أو أضف <code dir="ltr">--worktree=&lt;task&gt;</code> داخل مستودع git). وداخل تلك الجلسة، نفّذ مباشرة، أو استخدم <code dir="ltr">$ultragoal</code> لتشغيلات دائمة متعددة الأهداف، أو <code dir="ltr">$team</code> للعمل المتوازي المنسَّق، أو <code dir="ltr">$plan</code> حين تحتاج المهمة إلى تخطيط صريح أولًا. واستخدم <code dir="ltr">/goal</code> حين تحتاج المهمة نفسها إلى بنية هدف دائم ونقاط تحقق يظل Codex يطابقها عبر جولات المحادثة.
وحين لا تتوفر ردود `get_goal` الأصلية أو تغلّفها طبقة نقل الأداة، يحافظ Ultragoal على الحالة المستندة إلى الملفات دون ادعاء الإتمام؛ راجع [Ultragoal goal-mode diagnostics and recovery](../ultragoal.md).

أضف افتراضيًا من 2 إلى 5 مهارات ذات صلة فقط. يُسمح بمهارات أكثر حين يبرر نطاق المهمة ذلك، لكن تحميل فهرس كبير يمثّل غالبًا مشكلة في ميزانية السياق وجودة الانتباه، لا عائقًا صلبًا في المحلل أو بيئة التشغيل. ولا تعدّه عائقًا فعليًا في بيئة التشغيل إلا حين يفشل أمر ما بخطأ فعلًا.

نمط يجب تجنبه:

<div dir="ltr">

```text
omx --madmax --xhigh
# ثم تحميل 20 مهارة فورًا "احتياطًا" قبل وصف المهمة.
# هذا يضخّم سياق الجلسة ويجعل النموذج يصرف انتباهه إلى سير عمل لا صلة له بالمهمة.
```

</div>

## تصوّر ذهني بسيط

OMX **لا** يحل محل Codex.

بل يضيف حوله طبقة عمل أفضل:
- **Codex** يؤدي عمل الوكيل الفعلي
- **الكلمات المفتاحية للأدوار في OMX** تجعل الأدوار المفيدة قابلة لإعادة الاستخدام
- **مهارات OMX** تجعل أنماط سير العمل الشائعة قابلة لإعادة الاستخدام
- **<code dir="ltr">.omx/</code>** يحفظ الخطط والسجلات والذاكرة وحالة التشغيل

**التوجيهات الدائمة** تُحفَظ في <code dir="ltr">.omx/project-memory.json</code>: `omx project-memory add-directive --input '{"directive":"...","priority":"high","ttl":"1d"}' --json` (أو `expires_at` بتوقيت ISO)، و`list-directives`، و`remove-directive --input '{"id":"dir-xxxxxxxx"}' --json`. تُتجاهَل التوجيهات المنتهية وتُحذف عند الكتابة التالية. أما التوجيهات النشطة ذات الأولوية `high` (الأحدث أولًا، بحد أقصى للعدد والأحرف، مع ذكر معرّفاتها) فتُحقن عبر طبقة AGENTS (في قسم خاص بها) وعبر SessionStart الأصلي (الذي يتخطى ما تحمله الطبقة مسبقًا)، ويُعاد قراءتها مع كل مهمة تُسنَد في الفريق. ويقبل <code dir="ltr">remove-directive &lt;id&gt;</code> المعرّف أيضًا وسيطًا موضعيًا. الحدود: 2000 حرف لكل توجيه، و50 توجيهًا نشطًا.

ينبغي لمعظم المستخدمين أن ينظروا إلى OMX على أنه **توجيه أفضل للمهام + سير عمل أفضل + بيئة تشغيل أفضل**، لا مجموعة أوامر يشغّلونها يدويًا طوال اليوم.

## ابدأ من هنا إن كنت جديدًا

1. إن كان Codex CLI موجودًا، فتحقق منه بالأمر `codex --version` وثبّت OMX أو حدّثه بالأمر `npm install -g oh-my-codex`؛ وإلا فثبّت <code dir="ltr">@openai/codex</code> على حدة أولًا إن أردت أن يدير npm أداة Codex
2. بعد التثبيت أو بعد صدور إصدار جديد فعلي من OMX، شغّل `omx setup --scope project --merge-agents` من مشروع git المستهدف، أو `omx setup --scope user` لإعداد Codex على مستوى المستخدم، أو استخدم `omx update` إن أردت أيضًا أن يتحقق npm من أحدث إصدار ويثبّته قبل تحديث الإعداد
3. شغّل `omx doctor` بعد [فحص `CODEX_HOME` في نطاق المشروع](#جلسة-أولى-جيدة)، عند الحاجة
4. شغّل اختبار تنفيذ فعليًا: `codex login status` و<code dir="ltr">omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"</code>
5. شغّل `omx` في المجلد الذي تحققت منه. وإن كنت تستخدم إعداد نطاق المشروع في شجرة عمل منفصلة، [فجهّز شجرة العمل تلك وتحقق منها أولًا](#جلسة-أولى-جيدة).
6. استخدم <code dir="ltr">$deep-interview "..."</code> حين يكون الطلب أو حدوده غير واضحة بعد
7. استخدم <code dir="ltr">$ralplan "..."</code> للموافقة على الخطة ومراجعة المفاضلات
8. استخدم <code dir="ltr">$ultragoal</code> أو <code dir="ltr">$team</code> حين تحتاج المهمة إلى تنفيذ دائم أو متوازٍ؛ وأضف <code dir="ltr">/goal</code> حين ينبغي أن تكون بنية الهدف الدائم ونقاط التحقق صريحة

## سير العمل الموصى به

<code dir="ltr">$autopilot</code> هو المنسّق الأساسي المعتمد لسير العمل المرحلي <code dir="ltr">$deep-interview -&gt; $ralplan -&gt; $ultragoal</code>. هذه السلسلة هي سلوكه الافتراضي المميز، مع بقاء كل مرحلة قابلة للاستدعاء على حدة حين تكون مدخلات المراحل السابقة مستوفاة.

1. <code dir="ltr">$deep-interview</code> — إزالة الغموض بأسئلة سقراطية متكررة، مع حالة قابلة للاستئناف، ومخرجات متطلبات جاهزة للتنفيذ.
2. <code dir="ltr">$ralplan</code> — تخطيط معماري ودراسة جدوى وتخطيط بالتوافق بناءً على مخرجات deep-interview.
3. <code dir="ltr">$ultragoal</code> — تنفيذ دائم متعدد الأهداف مع نقاط تحقق في سجل <code dir="ltr">.omx/ultragoal</code>.
4. <code dir="ltr">$team</code> — تنفيذ متوازٍ منسَّق حين تستفيد مهمة من عدة مسارات.

<code dir="ltr">$deep-interview</code> مرحلة متطلبات مستقلة، لا اسم بديل لـ <code dir="ltr">$plan --interview</code>، ولا تنفّذ أي شيء مباشرة. مهارات التخطيط تتوقف عند مخرجات التخطيط؛ أما تغييرات الكود فتحتاج إلى مسار تنفيذ صريح (<code dir="ltr">$ultragoal</code> أو <code dir="ltr">$team</code>).

وداخل مهمة في Ultragoal، لا تستخدم <code dir="ltr">$team</code> إلا حين تستفيد تلك المهمة من تنفيذ متوازٍ منسَّق.

## الأدوات الشائعة داخل الجلسة

| الأداة | استخدمها لـ |
| --- | --- |
| <code dir="ltr">$plan "..."</code> | التخطيط والتوضيح الاختياريين (وضع <code dir="ltr">--interview</code>) |
| <code dir="ltr">$ultragoal "..."</code> | إتمام دائم متعدد الأهداف بعد اعتماد الخطة |
| <code dir="ltr">$team "..."</code> | تنفيذ متوازٍ منسَّق حين يكون العمل كبيرًا بما يكفي |
| <code dir="ltr">/skills</code> | تصفّح المهارات المثبتة والأدوات المساعدة |
| <code dir="ltr">/goal ...</code> | بنية هدف دائم ونقاط تحقق للمهام التي يجب أن تطابق تقدّمها عبر جولات المحادثة |
| <code dir="ltr">omx mission &lt;file&gt;</code> | تشغيل دفعات متتالية من الموجّهات أو قوائم المهام عبر `omx exec`، مع ملفات <code dir="ltr">.omx/missions/&lt;slug&gt;/summary.json</code> و`ledger.jsonl` للمشغّل |

## أدوات متقدمة / للمشغّلين

هذه مفيدة، لكنها ليست المسار الرئيسي للبدء.

### الإشراف على الجلسات

افتراضيًا، يفحص الإشراف كل جلسات OMX النشطة المكتشفة، بما فيها الجلسات في
مشاريع أخرى. استخدم <code dir="ltr">omx supervision --omx-session-id &lt;id&gt; "&lt;problem&gt;"</code> لفحص
جلسة تشغيل OMX نشطة واحدة (لا معرّف محادثة Codex أو rollout). وتفشل الأهداف
المفقودة أو الملتبسة دون بديل احتياطي. وتظل فحوص الجهاز كله تعمل على حدة.
والنص الموضعي يصف المشكلة دائمًا.

حين توجد نتائج، يتلقى تحليل Codex افتراضيًا وصف المشكلة
وأدلة النتائج وملخصًا تشخيصيًا. وقد تشمل الأدلة
أسطر أوامر ومقتطفات من سجلات الخطّافات. ويتلقى كل مسار تحليل معرّفات
الجلسات ومجلدات العمل وحالة سير العمل وتفاصيل العوائق من كل
الجلسات المفحوصة، مع عيّنة من معرّفات عمليات OMX وHUD وأنواعها واستهلاكها للمعالج
والذاكرة. استخدم <code dir="ltr">omx supervision --no-analyze "&lt;problem&gt;"</code> لتخطي تحليل
النموذج. ومع ذلك يتلقى GitHub بصمات النتائج للبحث عن التكرارات.

أبقِ مخرجات الطرفية والملفات داخل <code dir="ltr">.omx/supervision/</code> محلية. ومع
<code dir="ltr">--publish-issues</code>، يستطيع الإشراف نشر مشكلات P0/P1 المؤهلة في مستودع OMX
العام دون أن يطلب منك مراجعة المسودة. فهو يولّد نص مشكلة جديدًا
من وصف المشكلة وأدلة النتائج وبيانات الجلسة الوصفية وأي
مخرجات تحليل. والإبلاغ التلقائي يتجاهل تعديلاتك على المسودات المحفوظة. ولمراجعة المشكلة
وحذف ما يلزم منها قبل مشاركتها، شغّل الأمر دون <code dir="ltr">--publish-issues</code>، وعدّل الملف المناسب في
<code dir="ltr">drafts/</code>، ثم أرسله يدويًا. راجع `omx supervision --help` للخيارات.

### مشغّل طابور المهمات

استخدم `omx mission` حين تكون لديك قائمة قصيرة من موجّهات OmX/Codex يجب أن تعمل واحدًا تلو الآخر، بدل فتح أمر صدفة منفصل لكل موجّه. ابدأ بالأمر `omx mission plan ./mission.md` أو `omx mission ./mission.md --dry-run` للتحقق من التحليل وفحص الملخص الدائم، ثم شغّل `omx mission run ./mission.md -- --model gpt-5` حين تجهز الموجّهات. ويمكن فحص التشغيلات المتوقفة بالأمر `omx mission status ./mission.md`، ومتابعتها بالأمر `omx mission resume ./mission.md`، وإيقافها من المشغّل بالأمر `omx mission mark ./mission.md --task task-002 --status blocked`، وإصلاحها مهمةً مهمةً بالأمر `omx mission rerun ./mission.md --task task-002`. راجع [`docs/mission.md`](../mission.md) لصيغة المدخلات ومخرجات الحالة وتفاصيل الملفات الناتجة.

يتحقق `resume` و`rerun` من مسار المدخلات المسجّل في الملخص، ثم ينفّذان موجّهات المهام المحفوظة.

### مستشارو المزوّدين

استخدم `omx ask` لإرسال مهمة مع إرشادات دور إلى أداة Claude أو Gemini أو Throng المحلية.

```bash
omx ask claude --agent-prompt executor "Review this change"
omx ask gemini --agent-prompt=planner --prompt "Plan the migration"
omx ask throng --agent-prompt planner "Review this migration plan"
omx ask throng --model 'codex/example-model@high' --prompt "Review this design"
```

يعمل Throng في وضع التخطيط ويتلقى الموجّه عبر stdin. ثبّته على PATH، أو استخدم صراحةً
<code dir="ltr">omx ask throng --via-mise "Review this plan"</code> لتدع mise ينزّل
[Throng 0.6.8](https://gitlab.com/mattbusel/throng/-/releases/v0.6.8) من GitLab عبر الواجهة الخلفية `gitlab`.
يدعم `--via-mise` أنظمة Linux (x64/arm64) وWindows x64؛ وعلى macOS ثبّت Throng على PATH ولا تستخدم `--via-mise`.
ويتطلب ذلك وجود mise 2025.7.7 أو أحدث على PATH واتصالًا بالشبكة في أول استخدام. استخدم نسخة موثوقة وتحقق من
مزوّد النموذج المهيأ قبل إرسال سياق المستودع. وقد تفرض النماذج البعيدة رسومًا
على الاستخدام. استخدم `--model 'codex/<model>@<effort>'` (مثل `codex/example-model@high`) لاختيار النموذج ومستوى جهد الاستدلال لكل استدعاء؛ ويتطلب Throng 0.6 أو أحدث، سواء كان على PATH أو عبر `--via-mise`. واحذفه للإبقاء على النموذج الافتراضي المهيأ في Throng. وكما مع المستشارين الآخرين، يحفظ OMX الموجّه والمخرجات في ملف محلي؛ ويسجّل ملف المستشار الموجّه المختار المطلوب، ولا يعرض الإعدادات الفعلية إلا عندما تؤكدها الواجهة الخلفية التابعة للمزوّد.

يستخدم الأمر `CODEX_HOME` إن كان مضبوطًا، أو مجلد <code dir="ltr">.codex</code> الخاص بالمشروع بعد إعداد المشروع، أو <code dir="ltr">&#126;/.codex</code> لإعداد المستخدم. ويبحث عن الدور بهذا الترتيب:

1. `prompts/<role>.md` في مجلد Codex الرئيسي المختار، بما في ذلك تجاوزات الموجّهات القديمة.
2. `developer_instructions` في `agents/<role>.toml` في ذلك المجلد، بما في ذلك التعليمات المخصصة والأدوار الأصلية التي يثبّتها إعداد الإضافة.
3. موجّه الدور بصيغة Markdown المضمّن في OMX.

يتطلب دور الفريق `team-executor` وجود ملف دور في مجلد Codex الرئيسي المختار.
وللأدوار الأصلية المخصصة، استخدم الاسم الظاهر في اسم ملف TOML.
والموجّه المختار الفارغ أو ملف الدور الأصلي غير الصالح يوقف الأمر بخطأ. ويسجّل ملف المستشار المهمة الأصلية والموجّه النهائي كلًّا على حدة.

### تصفية الجلسات حسب المشروع

استخدم <code dir="ltr">--project current</code> مع `omx session search` أو `friction` أو `usage` لمطابقة
المجلد الحالي تمامًا، بما في ذلك الأسماء البديلة في نظام الملفات. وهذا هو الافتراضي
مع `friction`. استخدم <code dir="ltr">--project all</code> لتضمين كل المجلدات، أو مرّر جزءًا من مسار
مثل <code dir="ltr">--project my-app</code> لمطابقة `my-app` و`my-app-old` معًا.

### تصدير محادثة سابقة

استخدم <code dir="ltr">omx session search "a phrase you remember"</code> للعثور على معرّف جلسة، ثم
`omx session export <session-id> --output conversation.md` لحفظ محادثتها.
يقبل التصدير معرّفًا كاملًا أو بادئة فريدة، ويشمل النصوص الكاملة النشطة والمؤرشفة
من مجلدات Codex الرئيسية نفسها التي يكتشفها البحث في الجلسات. استخدم
<code dir="ltr">--format json</code> لمخرجات منظَّمة، و<code dir="ltr">--include-tools</code> لوسائط الأدوات
ومخرجاتها، أو <code dir="ltr">--codex-home &lt;path&gt;</code> لاختيار مجلد رئيسي واحد. وإن حذفت <code dir="ltr">--output</code> فستُكتب المخرجات
إلى stdout؛ ولا يُكتب أبدًا فوق ملف مخرجات موجود.

افتراضيًا تُضمَّن رسائل المستخدم والمساعد فقط. وتُستبعد تعليمات النظام والمطوّر
وسجلات التفكير؛ ولا يُحذف شيء من نص الرسائل.
راجع [session export](../session-export.md) للسجلات المدعومة والأمثلة.

### فحص استهلاك الجلسات للرموز

شغّل `omx session usage --since 7d --sort tokens` لفحص الاستهلاك التراكمي المسجّل
للرموز (tokens) عبر الجلسات المحلية النشطة والمؤرشفة. أضف <code dir="ltr">--project current</code>
أو <code dir="ltr">--session &lt;id-fragment&gt;</code> لتضييق الاختيار، و<code dir="ltr">--json</code> لمخرجات
منظَّمة، و<code dir="ltr">--codex-home &lt;path&gt;</code> لفحص مجلد رئيسي واحد. يحدّ <code dir="ltr">--limit</code> عدد الجلسات
المعروضة؛ لكن المجاميع تظل تغطي كل النتائج المطابقة. وتُحسب النسخ المكررة من الجلسة نفسها
مرة واحدة، ويُذكر القياس المفقود على أنه غير معروف.

يختار <code dir="ltr">--since</code> الجلسات حسب آخر نشاط مسجّل لها. وقد تشمل عدّاداتها
عملًا أسبق، لذا فهذا ليس تقريرًا عن استهلاك فترة معينة ولا تقريرًا للفوترة.
والمدخلات المخزّنة مؤقتًا ومخرجات التفكير جزء من المدخلات والمخرجات. راجع
[session usage](../session-usage.md) لمعنى اللقطات والتغطية.

### تشخيص الخط الزمني لتنفيذ جلسة

شغّل <code dir="ltr">omx session timeline &lt;session-id&gt;</code> لفحص استدعاءات الأدوات وحدود الجولات
وعمليات ضغط السياق دون تصدير نص المحادثة. تُربط الاستدعاءات
بنتائجها عبر معرّف الاستدعاء، بما فيها الاستدعاءات المتوازية، ويعرض التقرير
حالات الفشل الصريحة والاستدعاءات غير المطابقة والمدد المرصودة ومجاميع كل أداة
مع مراعاة مساحات الأسماء.
استخدم <code dir="ltr">--kind tools --sort duration --limit 10</code> للعثور على الاستدعاءات البطيئة، و<code dir="ltr">--status failed</code>
لفحص حالات الفشل، أو <code dir="ltr">--tool &lt;name&gt;</code> للتركيز على أداة واحدة. وتؤثر عوامل التصفية وتقسيم الصفحات
في قائمة الأحداث؛ أما أعداد الملخص فتغطي الجلسة كلها دائمًا.

يدعم الأمر المعرّفات الكاملة أو البادئات الفريدة، والجلسات النشطة والمؤرشفة،
و<code dir="ltr">--codex-home &lt;path&gt;</code>، وتقارير JSON عبر <code dir="ltr">--json --output timeline.json</code>.
وتبقى المدد غير المعروفة غير معروفة، والنتيجة المسجّلة دون خطأ صريح
لا تثبت النجاح. راجع [session timeline](../session-timeline.md) للسجلات
المدعومة ومعاني الحالات والأمثلة.

### تحليل أداء كل جولة على حدة

شغّل `omx session turns <session-id> --sort duration --limit 5` للعثور على الجولات البطيئة،
أو <code dir="ltr">--sort failures</code> لتحديد الجولات التي فشلت فيها استدعاءات أدوات. يتضمن كل صف
الحدود المسجّلة ونتائج الأدوات وعمليات الضغط وتفصيلًا لوقت الأدوات
مع مراعاة مساحات الأسماء. وتُدمج فترات الاستدعاءات المتوازية عند قياس وقت الأدوات،
فلا يُحسب الانتظار المتداخل مرتين.

استخدم <code dir="ltr">--status aborted</code> أو <code dir="ltr">--turn &lt;id&gt;</code> أو <code dir="ltr">--json --output turns.json</code> لتضييق
التقرير أو حفظه. وتبقى القياسات المفقودة والملكية الملتبسة ظاهرة؛
ولا يُحسب الوقت المنقضي الآخر إلا حين يكون وقت الأدوات مغطّى بالكامل. راجع
[session turns](../session-turns.md) للإسناد والتوقيت وتقسيم الصفحات.

### مقارنة جلستين

استخدم <code dir="ltr">omx session compare &lt;baseline-id&gt; &lt;candidate-id&gt;</code> لمقارنة أعداد التنفيذ
وحالات الفشل الصريحة وتوقيت الأدوات مع مراعاة مساحات الأسماء بعد تغيير في سير العمل.
يميّز التقرير بين الأدوات المضافة والمحذوفة، ويحافظ على القياسات غير المعروفة،
ويعرض التغييرات بالقيم المطلقة وبالنسب المئوية. استخدم <code dir="ltr">--sort duration</code> للعثور على
أكبر زيادات في متوسط زمن الاستجابة، أو <code dir="ltr">--json --output comparison.json</code> لحفظ التقرير.

وللأتمتة، يُنهي <code dir="ltr">--fail-on-regression</code> التشغيل بالرمز 2 عند رصد تراجعات، وبالرمز 3 عند
أدلة غير حاسمة. ويغيّر <code dir="ltr">--max-duration-increase 10</code> العتبة الافتراضية البالغة 20% لمتوسط
زمن استجابة الأدوات؛ وتتطلب فحوص زمن الاستجابة تغطية كاملة للتوقيت في
الجلستين. ولا تغيّر عوامل تصفية العرض أبدًا تقييم الجلسة كاملة. قارن
أحمال عمل متشابهة، وراجع [session comparison](../session-compare.md) لاختيار
الجلسات عبر عدة مجلدات رئيسية، وفجوات الأدلة، ومعاني رموز الخروج.

### بيئة تشغيل الفريق

استخدم بيئة تشغيل الفريق حين تحتاج تحديدًا إلى تنسيق دائم عبر tmux وأشجار العمل، لا بوصفها الطريقة الافتراضية لبدء استخدام OMX. وفي تطبيق Codex أو في الجلسات العادية خارج tmux، تعامل مع `omx team` على أنه أداة صدفة تعمل ببيئة tmux، لا سير عمل متاح مباشرة داخل التطبيق؛ وشغّل OMX CLI من الصدفة أولًا إن كنت تريد فعلًا التنفيذ بالفريق.

يرتّب الفريق التفاعلي نافذة tmux الخاصة بالقائد، ويرفض استخدام نافذة فيها أجزاء (panes) لجلسات أخرى. وشجرة عمل Git النظيفة لا تعزل ذلك التخطيط. فإن كانت النافذة مشتركة، فافتح نافذة tmux جديدة (`Ctrl-b c` مع البادئة الافتراضية)، وشغّل OMX فيها، ثم أعد محاولة `omx team`. واترك الأجزاء الموجودة مفتوحة.

حين يعمل الفريق داخل مهمة في Ultragoal، تبقى حالة Ultragoal ملكًا للقائد: يرفع العمّال أدلة جاهزة لنقاط التحقق بدل تعديل <code dir="ltr">.omx/ultragoal</code> مباشرة. ويتسامح بدء الفريق مع ملفات Ultragoal القديمة أو التالفة إن كانت لعمل غير مرتبط، لكن تشغيلات الفريق المرتبطة صراحةً بـ Ultragoal تظل تفشل فشلًا آمنًا. ويكتب بدء الفريق أيضًا <code dir="ltr">.omx/state/team/&lt;team-name&gt;/preflight-context.json</code> كي يمكن استئناف تشغيلات الفريق الكبيرة بعد ضغط السياق، مع المهمة الأصلية وتوزيع العمّال وسياق Ultragoal وقائمة التحقق.

وفي الأعمال الصغيرة جدًا غير القابلة للتجزئة، قد يقصر الفريق التوزيع الضمني على عامل واحد ويطبع تحذيرًا من الإفراط في التنسيق؛ ولا تمرّر عددًا صريحًا للعمّال إلا إن كانت كلفة التنسيق الإضافية مقصودة.

```bash
omx team 3:executor "fix the failing tests with verification"
omx team status <team-name>
omx team resume <team-name>
omx team shutdown <team-name>
```

الأمر <code dir="ltr">omx team status [&lt;team-name&gt;] [--json]</code> يراقب الحالة الموجودة فقط، لذا يمكن
تشغيله على جذر OMX للقراءة فقط. فهو لا يستعيد المطالبات المنتهية، ولا يوصل
رسائل صندوق البريد، ولا يدمج commits العمّال، ولا يحدّث حالة التشغيل. ودون اسم
فريق، لا يحدد الأمر إلا فريقًا فريدًا يتبع جلسة القائد الحالية؛
فحدّد اسمًا صريحًا حين لا يتوفر سياق مطابق.

والأمر `omx tmux-hook status` للمراقبة كذلك. فإن كانت تهيئة الخطّاف مفقودة،
فإنه يبلغ عن ذلك دون إنشاء ملفات؛ استخدم `omx tmux-hook init` لتهيئتها
صراحةً.


### الإعداد وdoctor وHUD

هذه أدوات للمشغّلين والدعم:
- قد يخزّن تثبيت إضافة Codex أو اكتشافها من السوق الإضافةَ مؤقتًا في <code dir="ltr">${CODEX_HOME:-&#126;/.codex}/plugins/cache/$MARKETPLACE_NAME/oh-my-codex/$VERSION/</code> (وقد تستخدم التثبيتات المحلية `local` معرّفًا للإصدار)؛ وتضم الإضافة المحزومة بيانات مرافقة خاصة بها لخطّافات دورة حياة Codex الرسمية، وخوادم توافق MCP الاختيارية، والتطبيقات (MCP والتطبيقات معطلة افتراضيًا)، لذا تظل مقترنة بأداة `omx` المثبتة للتنفيذ في بيئة التشغيل
- يثبّت الإعداد المحدد النطاق الموجّهات والمهارات وهيكل AGENTS و<code dir="ltr">.codex/config.toml</code>، و(للتثبيتات القديمة أو إصدارات Codex الأقدم التي لا تدعم `plugin_hooks`) خطّافات Codex الأصلية التي يديرها OMX في <code dir="ltr">.codex/hooks.json</code>
  - يحافظ تحديث الإعداد على مدخلات الخطّافات غير التابعة لـ OMX في <code dir="ltr">.codex/hooks.json</code>، ولا يعيد كتابة إلا الأغلفة التي يديرها OMX
  - يُبقي إعداد الإضافة `AGENTS.md` إرشادات دائمة رغم أن المهارات والخطّافات المضمّنة تأتي من ذاكرة الإضافة المؤقتة؛ ويعدّ `omx doctor` غياب `AGENTS.md` بنطاق دائم في وضع الإضافة فحصًا فاشلًا، لأن ملف AGENTS الخاص بالجلسة لن يحوي حينها إلا إرشادات طبقة التشغيل
  - يحافظ `omx setup --merge-agents` على إرشادات `AGENTS.md` الموجودة في المشروع، مع إدراج أقسام OMX المولَّدة أو تحديثها بين <code dir="ltr">&lt;!-- OMX:AGENTS:START --&gt;</code> / <code dir="ltr">&lt;!-- OMX:AGENTS:END --&gt;</code>؛ ويسجّل <code dir="ltr">--no-merge-agents</code> اختيارًا صريحًا بعدم الدمج في هذا السياق، أما <code dir="ltr">--clear-merge-agents-policy</code> فيزيل الاختيار المسجّل دائمًا ولا يمكن جمعه مع خيار تعيين. تُحفَظ السياسة لكل جذر عمل (حتى في نطاق المستخدم)، ولا تُعاد في التحديثات الفورية والمؤجلة إلا إن كان نطاقها المحفوظ صالحًا ومطابقًا، ولا تكون أبدًا سياسة فرض أو سياسة افتراضية.
  - في ملف `AGENTS.md` مستقل يولّده OMX، ضع تعليماتك الشخصية بين <code dir="ltr">&lt;!-- USER:OMX:POLICY:START --&gt;</code> و<code dir="ltr">&lt;!-- USER:OMX:POLICY:END --&gt;</code>. تحتفظ تحديثات الإعداد بهذه الكتل. وفي نطاقي المستخدم والمشروع كليهما، يتركها `omx uninstall` بترتيبها في `AGENTS.md` ويحذف الإرشادات المولَّدة. وإن رصد الإعداد تعديلات محلية داخل منطقة مُدارة، فإنه يحافظ على الملف، ويكتب نسخة احتياطية <code dir="ltr">.bak</code>، ويطبع أمر استعادة واحدًا؛ راجع [AGENTS.md conflict recovery](../troubleshooting.md#recover-from-an-agentsmd-managed-region-conflict).
  - يحذف `omx uninstall` الأغلفة التي يديرها OMX من <code dir="ltr">.codex/hooks.json</code>، لكنه يُبقي الملف إن بقيت فيه خطّافات للمستخدم
- يتحقق `omx update` من npm فورًا، ويثبّت أحدث إصدار من OMX تثبيتًا عموميًا (global)، ثم يعيد تشغيل مسار تحديث الإعداد التفاعلي نفسه
- التحقق من التحديثات عند التشغيل يجري على فترات متباعدة ويسألك افتراضيًا؛ استخدم `OMX_AUTO_UPDATE=0` لتعطيله أو `OMX_AUTO_UPDATE=defer` لجدولة التحديثات المؤجلة دون سؤال
- عند التشغيل، يصلح OMX مشكلات التوافق المعروفة في `config.toml` النشط. راجع [config repair and concurrent edits](../troubleshooting.md#config-repair-and-concurrent-edits).
- مستويات نماذج الوكلاء: المستوى المتقدم frontier (`OMX_DEFAULT_FRONTIER_MODEL`) افتراضيه `gpt-6.3-astra` للأدوار `planner` و`architect` و`critic`؛ والمستوى القياسي standard (`OMX_DEFAULT_STANDARD_MODEL`) افتراضيه `gpt-6.2-sol` لكل الأدوار الأخرى غير spark؛ ومستوى spark (`OMX_DEFAULT_SPARK_MODEL`) افتراضيه `gpt-6-luna` للأدوار `explore` و`style-reviewer` و`vision`. لا يرث المستوى القياسي أبدًا من frontier، ولا يرث spark أبدًا النموذج الرئيسي. وأولوية كل دور هي: <code dir="ltr">agentModels[role]</code> في <code dir="ltr">.omx-config.json</code> > متغير بيئة المستوى > القيمة الافتراضية المضمّنة للمستوى. أما النموذج في جذر `config.toml` فهو لجلسة القائد الرئيسية فقط (يضع الإعداد `gpt-6.2-sol`)، ولا يؤثر في مستويات الوكلاء؛ و`agentModels` فارغ افتراضيًا. ويظل مستوى التفكير (reasoning effort) خاصًا بكل دور، ويمكن تجاوزه عبر `agentReasoning`
- توجيه النماذج ومتغيرات البيئة في <code dir="ltr">.omx-config.json</code> موثّق في [the model/env routing reference](../reference/omx-config-schema-routing.md)؛ ولا تعدّل إلا المفاتيح التي يدعمها إصدار OMX المثبت لديك
- إن كان عميل Codex أو حسابك لا يتيح GPT-6.3 Astra، فراجع [frontier model compatibility](../reference/omx-config-schema-routing.md#frontier-model-compatibility) لمواصلة استخدام GPT-6.2 Astra.
- مكان اختيار النموذج هو <code dir="ltr">.omx-config.json</code> (`agentModels` والقيم الافتراضية للمستويات)، لا ترويسات ملفات <code dir="ltr">.codex/agents/&#42;.toml</code> المولَّدة. يعيد الإعداد والتحديث توليد حقول النموذج تلك؛ ويبلغ `omx doctor` عن أي انحراف، وعمّا إذا كانت `developer_instructions` مخصصة أو نسخة قديمة ملتبسة. راجع [agent tiers](../shared/agent-tiers.md).
  - إن لم يكن في ملف الدور إعدادات للنموذج أو المزوّد أو التفكير، ولم يطابق التثبيت المسجّل، فإن الإعداد العادي يحافظ على الملف كله. ولإعادة توليد ذلك الدور، انقل ملف TOML الخاص به إلى مكان احتياطي وأعد تشغيل `omx setup` بالنطاق نفسه.
- يتحقق `omx doctor` من التثبيت حين يبدو أن شيئًا ما خطأ؛ لكنه لا يثبت أن ملف تعريف Codex النشط قادر على إجراء استدعاء نموذج بمصادقة صحيحة
- `omx hud --watch` أداة مراقبة وعرض حالة، لا سير عمل المستخدم الأساسي
- تظهر فرق الجلسة النشطة باسمها وعدد عمّالها بجوار إصدار OMX (مثلًا: <code dir="ltr">[OMX#0.21.4] team:checkout (3 workers) | repo/branch</code>) في كل إعدادات HUD المسبقة، قبل تسميات المستودع الطويلة. وحين يكون ultragoal نشطًا، يتقدّم أيضًا الملخص المشترك لـ ultragoal والفريق على تسميات المستودع والأوضاع الأخرى. ويظل اكتشاف الفرق محصورًا في الجلسة؛ فلا يعرض فرق الجلسات الأخرى، ولا يغيّر توقيت نشر بدء الفريق لحالته النشطة.
- تحت الملخص، يحصل كل وكيل في الفريق على صف يتحدّث مباشرة، فيه اسمه وآخر حالة أبلغ عنها (`working` أو `idle` أو `blocked` أو `done` أو `failed` أو `draining` أو `unknown`)، ومعرّف مهمته الحالية، ودوره، ومعرّف جزء tmux، وعمر آخر تحديث عند توفره. تبقى الأعمدة متحاذية مهما اختلفت أطوال الأسماء أو غابت الحقول؛ و`working` و`done` بالأخضر، بينما `blocked` و`failed` بالأصفر. يكبر HUD ليتسع للقائمة ويصغر بعد توقف الفريق. وتعرض ملفات الحالة المفقودة أو التالفة القيمة `unknown`؛ والحالة `working` المبلغ عنها ليست فحصًا لحياة العملية. وتُقرأ العضوية والحالة دون تعديل ملفات الفريق.
- عرض تقدّم إنهاء GitGuardex اختياري. أضف <code dir="ltr">"guardex": { "enabled": true }</code> إلى الملف المحلي للمشروع <code dir="ltr">.omx/hud-config.json</code> لعرض <code dir="ltr">gx:&lt;step&gt;/&lt;total&gt; &lt;phase&gt;</code>؛ وتظهر مرحلتا المراجعة والإصلاح التلقائي الجاريتان متحركتين في HUD. ولا يقرأ OMX حالة Guardex حين يغيب هذا الخيار أو تكون قيمته false.

ارتفاع قائمة الفريق في tmux محدود بأبعاد النافذة الحية وأبعاد القائد وHUD، مع حجز نصف الصفوف المشتركة على الأقل للقائد. ويُمثَّل العمّال الذين لا يتسع لهم المكان بصف فائض <code dir="ltr">+N workers</code>. وتعيد حلقة المراقبة القياس بعد تغيير الحجم؛ وحين تكون الأبعاد غير معروفة يبقى HUD مضغوطًا بدل أن يتمدد دون ضابط.

أما الجلسات التي لا تستخدم الفريق، فخطّافات Codex الأصلية هي الآن الواجهة الأساسية لدورة الحياة:
- `plugins/oh-my-codex/hooks/hooks.json` = تسجيلات الخطّافات الرسمية الخاصة بالإضافة، لتثبيتات الإضافة
- <code dir="ltr">.codex/hooks.json</code> = تسجيلات خطّافات Codex الأصلية القديمة أو الاحتياطية، محفوظة للتثبيتات القديمة وإصدارات Codex الأقدم
- <code dir="ltr">.omx/hooks/&#42;.mjs</code> = خطّافات إضافات OMX
- `omx tmux-hook` / notify-hook / derived watcher = مسارات tmux وبيئة التشغيل الاحتياطية

راجع [Codex native hook mapping](../codex-native-hooks.md) لجدول الخطّافات الأصلية والاحتياطية الحالي.

### استكشاف الأخطاء: جاهزية خضراء زائفة

نجاح `omx doctor` يعني أن التثبيت وتوصيلات بيئة التشغيل المحلية تبدو سليمة. فإن ظل التنفيذ الفعلي يفشل، فافحص البيئة التي يستخدمها Codex فعلًا:

- شغّل `codex login status` و[اختبار التنفيذ](../troubleshooting.md#install-success-vs-real-execution-success) من الصدفة أو ملف التعريف نفسه الذي سيشغّل OMX.
- في الصدفات ذات HOME مخصص أو ملف شخصي مخصص أو داخل حاوية أو خدمة، تأكد من أن <code dir="ltr">&#126;/.codex</code> النشط (أو `CODEX_HOME`) هو الذي يحوي المصادقة والتهيئة المتوقعتين. ولا تفترض أن <code dir="ltr">&#126;/.codex</code> الخاص بمستخدمك المعتاد مرئي هناك.
- إن كنت تعتمد على وسيط (proxy) محلي متوافق مع OpenAI، فتأكد من أن <code dir="ltr">&#126;/.codex/config.toml</code> النشط يتضمن `openai_base_url` المتوقع؛ وإلا فقد يُرسَل المفتاح الصادر عن الوسيط إلى نقطة النهاية الافتراضية ويفشل بأحد الأخطاء `401 Unauthorized` أو `Missing bearer or basic authentication in header` أو `Incorrect API key provided`.
- إن أبلغ `omx doctor --team` أو الاستئناف عن فريق عالق مثل `resume_blocker` أو جلسة tmux مفقودة، فنظّف حالة التشغيل الميتة قبل إعادة المحاولة:

```bash
omx team shutdown <team-name> --force --confirm-issues
omx cancel
omx doctor --team
```

لا تستخدم الإيقاف القسري للفريق إلا مع فريق تأكدت أنه ميت أو تركته عن قصد.

إن ظل `Shift+Enter` يرسل الرسالة بدل إدراج سطر جديد داخل جلسة tmux يديرها OMX، فراجع [Troubleshooting execution readiness](../troubleshooting.md#shiftenter-submits-instead-of-inserting-a-newline-in-tmux-backed-omx-sessions). فإصدار OMX الحالي يفعّل أصلًا تمرير المفاتيح الموسّعة في tmux حول مسارات تشغيله لـ Codex، لذا فالفشل المستمر غالبًا مشكلة في قدرات طرفية tmux أو في اكتشافها، لا نقص في ميزات OMX.

### Sparkshell

- <code dir="ltr">omx sparkshell &lt;command&gt;</code> مخصص للفحص من الصدفة مباشرة وللتحقق المحدود
- للبحث في المستودع للقراءة فقط، استخدم أدوات فحص المستودع المعتادة في Codex أو الوكلاء الفرعيين (أُزيل الأمر المُهمَل `omx explore`)
- نموذجا الملخص الأساسي والاحتياطي في Sparkshell افتراضيهما `gpt-6-astra`؛ اضبط `OMX_SPARKSHELL_FALLBACK_MODEL` على نموذج مختلف لتفعيل نموذج احتياطي مستقل
- متغيرات البيئة التي تتجاوز إعدادات sparkshell محدودة عن قصد: `OMX_SPARKSHELL_BIN` يحدد مسار الملف التنفيذي الأصلي المرافق، و`OMX_SPARKSHELL_MODEL` يحدد نموذج الملخص الأساسي، و`OMX_SPARKSHELL_FALLBACK_MODEL` يحدد نموذج إعادة المحاولة، و`OMX_SPARKSHELL_MODEL_INSTRUCTIONS_FILE` يحدد تعليمات الملخص، و`OMX_SPARKSHELL_SUMMARY_TIMEOUT_MS` يتحكم في مهلة ملخص واجهة API المحلية

أمثلة:

```bash
omx sparkshell git status
omx sparkshell --tmux-pane %12 --tail-lines 400
```

### تشخيصات TypeScript

```bash
omx code-intel lsp_diagnostics_directory --input '{"directory":"."}' --json
```

تُحتسب تشخيصات المترجم ضمن `totalErrors` و`totalWarnings`. وتعرض الأداة
التشخيصات التي ليس لها موضع في ملف ضمن `globalDiagnostics`، وتجمّع
تشخيصات الملفات في `diagnosticsByFile`. ينتهي الفحص المكتمل بالرمز
`0`، حتى حين يبلغ المترجم عن أخطاء. والمجلد الذي ليس فيه
ملف تهيئة TypeScript يعيد علامة الأمر `tsc skipped: no tsconfig found`.
وإن فشلت الواجهة الخلفية في البدء أو الإكمال، تعيد أداة سطر الأوامر `error` وتنتهي
بالرمز `1`. وتضع أداة MCP على الخطأ نفسه العلامة `isError: true`.

### Wiki

- `omx wiki` هو واجهة JSON عبر سطر الأوامر أولًا لعمليات الويكي؛ أما `omx_wiki` عبر MCP فللتوافق الصريح فقط
- تُحفَظ بيانات الويكي معرفةً خاصة بالمشروع داخل المستودع في <code dir="ltr">omx_wiki/</code>
- الويكي يعتمد على Markdown والبحث أولًا، لا على المتجهات (vectors) أولًا

أمثلة:

```bash
omx wiki list --json
omx wiki query --input '{"query":"session-start lifecycle"}' --json
omx wiki lint --json
omx wiki refresh --json
```

### ملاحظات المنصات لوضع الفريق

يعمل `omx team` بأفضل شكل على macOS/Linux مع `tmux`.
ويبقى Windows الأصلي مسارًا ثانويًا، وWSL2 هو الخيار الأفضل عمومًا إن أردت إعدادًا يعمل على Windows.
وعلى Windows الأصلي، يقبل OMX أداة `psmux` ملفًا تنفيذيًا متوافقًا مع tmux للمسارات القائمة على tmux التي يستخدمها أصلًا.

| المنصة | التثبيت |
| --- | --- |
| macOS | `brew install tmux` |
| Ubuntu/Debian | `sudo apt install tmux` |
| Fedora | `sudo dnf install tmux` |
| Arch | `sudo pacman -S tmux` |
| Windows | `winget install psmux` |
| Windows (WSL2) | `sudo apt install tmux` |

## مشكلات معروفة

### أجهزة Mac بمعالج Intel: استهلاك مرتفع للمعالج من `syspolicyd` / `trustd` عند البدء

في بعض أجهزة Mac بمعالج Intel، قد يرفع بدء OMX، خصوصًا مع <code dir="ltr">--madmax --high</code>، استهلاك المعالج في `syspolicyd` / `trustd` بشدة، بينما يتحقق Gatekeeper في macOS من عدد كبير من العمليات التي تبدأ في الوقت نفسه.

إن حدث ذلك، فجرّب:
- <code dir="ltr">xattr -dr com.apple.quarantine $(which omx)</code>
- إضافة تطبيق الطرفية لديك إلى قائمة السماح Developer Tools في إعدادات الأمان في macOS
- تقليل التزامن (مثلًا: تجنّب <code dir="ltr">--madmax --high</code>)

## التوثيق

- [دليل البدء](../getting-started.html)
- [دليل العرض التوضيحي](../../DEMO.md)
- [ميزة الويكي](../wiki-feature.md)
- [فهرس الوكلاء](../agents.html)
- [مرجع المهارات](../skills.html)
- [ربط خطّافات Codex الأصلية](../codex-native-hooks.md)
- [مسار هوية GitHub / PR / الحزمة](../pipeline/github-pr-package-identity.md)
- [التكاملات](../integrations.html)
- [استكشاف أخطاء جاهزية التنفيذ](../troubleshooting.md)
- [دليل OpenClaw / بوابة الإشعارات](../openclaw-integration.md)
- [المساهمة](../../CONTRIBUTING.md)
- [سجل التغييرات](../../CHANGELOG.md)

## اللغات

- [English](../../README.md)
- [한국어](./README.ko.md)
- [日本語](./README.ja.md)
- [简体中文](./README.zh.md)
- [繁體中文](./README.zh-TW.md)
- [Tiếng Việt](./README.vi.md)
- [Español](./README.es.md)
- [Português](./README.pt.md)
- [Русский](./README.ru.md)
- [Türkçe](./README.tr.md)
- [Deutsch](./README.de.md)
- [Français](./README.fr.md)
- [Italiano](./README.it.md)
- [Ελληνικά](./README.el.md)
- [Polski](./README.pl.md)
- [Українська](./README.uk.md)
- [Bahasa Indonesia](./README.id.md)
- [العربية](./README.ar.md)

## المساهمون

| الدور | الاسم | GitHub |
| --- | --- | --- |
| المؤسس والقائد | Yeachan Heo | [@Yeachan-Heo](https://github.com/Yeachan-Heo) |
| مشرف | Doyun Ha | [@HaD0Yun](https://github.com/HaD0Yun) |
| مشرف | Valeriy Pavlovich | [@iqdoctor](https://github.com/iqdoctor) |

## تاريخ النجوم

[![Star History Chart](https://api.star-history.com/svg?repos=Yeachan-Heo/oh-my-codex&type=date&legend=top-left)](https://www.star-history.com/#Yeachan-Heo/oh-my-codex&type=date&legend=top-left)

## الترخيص

MIT

## مقياس الظهور في GEO

يتضمن OmX مواصفة منتج [`geobench`](https://github.com/NomaDamas/geobench) لقياس معدل الإصابة في نماذج اللغة الكبيرة (LLM)، وMRR، وحصة الحضور، والاستشهادات.

- المواصفة: [`geobench/oh-my-codex.yaml`](../../geobench/oh-my-codex.yaml)
- دليل التشغيل: [`docs/geobench.md`](../geobench.md)

</div>
