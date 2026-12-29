import { artWarnings } from './art-model'
import { asset, cutReferences, newShot, type Project, type Shot } from './types'
import { bindingOf, linesOf, castFor } from './prep'
import { directionNotes, handoff, stage } from './acting'
import { delivery } from './director'
import { readTime } from './practice'
import { cueText, pinText, framesFor } from './quality'
import { actionPrompt, fightBlocking } from './action-timing'
import { hasPerformers, preferReferences } from './video'
export const guide = [
  [
    '真人表演',
    '单人三图依次给造型、神态、环境。双人六图按出镜角色顺序各放一组造型和神态，末两张给站位和环境。把起点、触发反应的事件和视线落点写进本镜，留出收势。全片的日夜变化放在对应镜头。',
  ],
  [
    '动作节拍',
    '先辨认发力、接触或闪避、承重、收势。前景遮满可拆拍，核对进出方向，按原片节拍复查抢拍和漏招。',
  ],
  [
    '长动作分阶段',
    '长镜头逐窗写动作，保持人物、服装、机位与运动惯性。用 || 分隔完整窗口提示。续拍只写接下来要发生的事，接点前后连看、连听。',
  ],
  [
    '从实际剪点接戏',
    '写清前镜已完成的动作、当前受力与下一步。插镜后找同机位参考，保留左右、视线、窗光、道具形状和持握手。区分无声微笑与出声笑。',
  ],
  ['先写这句话的用意', '试探、掩饰、打趣或改口。写清是什么令对方改变主意。让动作承担一部分台词。'],
  [
    '按表演拆镜定时',
    '逐镜试读，写清哪个字改变语气与表情。把句内犹豫和话后反应算进去，同时发生的动作只计一次。保留指定片长。get_direction 传 performance=true 可读示例。',
  ],
  [
    '让停顿里有事发生',
    '两人对话可试同框。手上在做什么，眼睛看向哪里，哪个字让动作停下来。短称呼和下半句尽量一口气说完。',
  ],
  [
    '先试听，再固定声音',
    '正式对白优先多参考。按发言顺序逐一核对实际发送的音色，保留口音，语气跟着新剧情走。',
  ],
  [
    '逐版本评片',
    '看动作前后和切口，听真实对白。比较表情、轮次、语速和环境声。空等能剪就剪，有硬伤再针对性补拍。',
  ],
  ['让环境声过切点', '延续同一空间的底声。对白时收住旋律，把音乐的变化放在人物改变态度或动作落定处。'],
  [
    '先定人，再定景',
    '每位角色绑定一张清晰定妆图和一段干净音色。写明位置、视线、光向和服装，换景仍保留五官与肤色。',
  ],
  [
    '听到哪句才有反应',
    '听者听到关键词后可以停下手上的事，或等话说完才移开目光。让前一种神态自然留到下一镜。',
  ],
  [
    '用上一镜接动作',
    '首帧选动作发生之前。接续时先对视，再靠近，避免跳过动机。接触时用稍远的机位检查侧脸、手和遮挡。',
  ],
  [
    '声音跟着表演',
    '台词逐句绑定说话人，话外留风、水或衣料声。H3 同步生成原声，配乐留到剪辑阶段，给尾音留余量。',
  ],
  ['保留原片再超分', '先看原片眼神、口型、手指和切点。合格后再做轻量细节增强，切换版本不会覆盖原片。'],
]
const styles: Record<string, string> = {
  电影写实: 'Natural cinematic light, true skin texture, subtle lens falloff and muted film colors.',
  温柔日常: 'A warm candid observation with soft window light, subtle smiles and unhurried gestures.',
  悬疑夜景: 'Low-key practical lighting, cool moonlit shadows, restrained reactions, readable eyes.',
  纪实观察: 'Observational documentary, eye-level lens, minute handheld drift and available light.',
  自然风光: 'Deep landscape layers, atmospheric perspective, tactile wind, natural color.',
  产品特写: 'Macro product photography, controlled softbox reflections and stable geometry.',
}
const rules: [RegExp, string][] = [
  [/湖|河边|岸边|水面/, 'Still water with reflections and a distant shore.'],
  [/雨|伞/, 'Fine rain catches the light and touches fabric.'],
  [/雪/, 'A dusting of snow moves slowly in cold air.'],
  [/傍晚|日落|夕阳|黄昏/, 'Late sunset rim light.'],
  [/早晨|清晨|日出/, 'Pale morning light.'],
  [/山|云海/, 'Layers of mountains recede into mist.'],
  [/街|城市/, 'A lived-in street with distant pedestrians.'],
  [/室内|屋里|家里|房间/, 'A quiet interior lit by a side window.'],
  [/门/, 'A doorway frames the subject.'],
  [/古装|修仙|仙侠|道友/, 'Period Chinese robes and hair ornaments move with a light breeze.'],
  [/现代/, 'Contemporary clothing and surroundings.'],
  [/剑/, 'A slender Chinese sword retains its shape.'],
  [/挥拳|出拳/, 'The fist drives forward from a planted stance.'],
  [/扫腿/, 'One supporting leg pivots as the other sweeps across.'],
  [/翻身落地/, 'Complete the rotation before settling into a low landing.'],
  [/符/, 'A small rectangular paper charm held between two fingertips.'],
  [/鸭/, 'A white duck glides across the water with a gentle wake.'],
  [/猫/, 'A small cat moves naturally, whiskers catching the light.'],
  [/船/, 'A small boat rocks gently on the water.'],
  [/花/, 'Delicate blossoms sway nearby.'],
  [/灯/, 'A small warm light glows.'],
  [/低头|垂眸/, 'The subject slowly glances down.'],
  [/抬眼|抬头/, 'The gaze lifts first, followed by the chin.'],
  [/对视|相望/, 'They meet each other’s gaze in silence.'],
  [/笑/, 'The eyes soften before a small smile appears.'],
  [/牵手|伸手/, 'After a pause one relaxed hand reaches out gently.'],
  [/飞行|御剑/, 'The camera tracks a smooth forward glide on a single sword.'],
  [/走|散步/, 'Natural alternating footsteps and weight transfer.'],
  [/回头|转身/, 'A slight shift of the eyes leads the turn.'],
  [/风/, 'Soft wind moves only loose hair and fabric.'],
  [/拥抱|抱住/, 'They approach slowly and lean into a gentle embrace.'],
  [/哭|泪/, 'A quiet breath and wet eyes, restrained emotion.'],
  [/特写|近景/, 'Tight close-up with soft background.'],
  [/远景|全景/, 'A wide establishing view.'],
  [/推进|推镜/, 'A slow optical push in.'],
  [/拉远|后退/, 'Ease the camera backwards slowly.'],
]
const cjk = /[\u3400-\u9fff]/
// A project's day-to-night arc should not replay inside each short take.
// Keep the source look intact and allow explicit lighting changes in the shot itself.
function changesTime(text: string) {
  const times = text.match(
    /\b(?:day(?:light|time)?|night(?:fall|time)?|midnight|sunrise|sunset|morning|evening|dawn|dusk|noon|twilight)\b|天亮|黎明|清晨|早晨|日出|日落|黄昏|白天|白昼|夜晚|夜色|黑夜|深夜|夜|昼/gi,
  )
  return !!(
    times &&
    times.length > 1 &&
    /\b(?:to|into|until|through|becomes?|gives? way)\b|[→至到转]|渐变|过渡|变为/i.test(text)
  )
}
export function shotLook(look: string) {
  const clauses = look.split(/[,，;；。\n]|[.!?](?=\s|$)/)
  const stable = clauses.filter((part) => !changesTime(part))
  return stable.length === clauses.length
    ? look
    : stable
        .map((s) => s.trim())
        .filter(Boolean)
        .join('. ')
}
const headings = [
  'subject_definitions',
  'summary',
  'retention_analysis',
  'detailed_description',
  'overall_soundscape',
  'non_diegetic_music',
]
export function draft(text: string) {
  const parts = text.trim().split(/\n+/).filter(Boolean)
  const scenes = parts.length === 1 ? parts[0].split(/(?<=[。！？.!?])\s*(?![”」])/).filter(Boolean) : parts
  return scenes.slice(0, 80).map((line, i) => {
    const speech = Array.from(line.matchAll(/“(.+?)”|「(.+?)」|"(.+?)"/g), (m) => m[1] || m[2] || m[3])
    const role = line.match(/^([\u4e00-\u9fa5a-zA-Z]{1,7})[：:](.*)/)
    const dialogue = role ? role[1] + '：' + role[2].replace(/[“”]/g, '') : speech.join('\n')
    const description = line.replace(/“.+?”|「.+?」|".+?"/g, '').trim() || line
    const shot: Shot = {
      ...structuredClone(newShot),
      id: crypto.randomUUID(),
      title: description.slice(0, 14),
      description,
      dialogue,
      seconds: Math.min(12, Math.max(4, Math.ceil(dialogue.length / 4) + 2)),
      seed: 12904 + i,
    }
    preferReferences(shot)
    return shot
  })
}
const baseHeadings = ['integrated_multimodal_description', ...headings.slice(4)]
export function compose(p: Project, s: Shot, frames = framesFor(s)): { prompt: string; warn: string[] } {
  // Each window needs its own complete H3 message. Dialogue beats require manual timing.
  if (!s.prompt.trim() && !s.dialogue.trim() && s.english.includes('||') && !s.motion?.beats?.length) {
    const parts = s.english.split('||')
    const phases = parts.map((english, i) =>
      compose(
        p,
        { ...s, acting: undefined, english: english.trim(), seconds: s.seconds / parts.length },
        Math.round(((i + 1) * frames) / parts.length) - Math.round((i * frames) / parts.length),
      ),
    )
    return {
      prompt: phases.map((v) => v.prompt).join('\n||\n'),
      warn: [...new Set([...directionNotes(p, s), ...phases.flatMap((v) => v.warn)])],
    }
  }
  const warn: string[] = [...directionNotes(p, s), ...artWarnings(p, s)]
  if (
    !s.prompt.trim() &&
    !s.motion &&
    s.acting?.beats?.some((b) => !b.line && b.at != null && b.at >= frames / 24 && b.at < s.seconds)
  )
    warn.push('实际生成帧数不足，末尾触发点没有写入原文。请前移或向上留足。')
  const input = s.refs.map((id) => asset(p, id)).filter((a) => !!a)
  const pics = input.filter((a) => a?.kind === 'image'),
    audio = input.filter((a) => a?.kind === 'audio')
  const bind = bindingOf(p, s)
  const lines = linesOf(s.dialogue)
  const acts = lines.map((l) => l.text)
  const labels = lines.map((l) => l.role || bind.voices[0]?.role || 'S1')
  const cast = castFor(p, s)
  const speaking = new Set([...labels, ...bind.voices.filter((v) => v.audio).map((v) => v.role)])
  const motion = s.mode === 'reference' ? s.motion : undefined
  const roles = [...new Set([...(motion?.people.map((p) => p.role) ?? []), ...speaking, ...(s.roles || [])])]
  const visual =
    (motion?.beats?.length ? s.english.replaceAll('||', ' ') : s.english).trim() || s.description.trim()
  // Legacy retries compare the exact automatically composed text to the queued recipe.
  const projectLook = s.modeSource ? shotLook(p.look) : p.look
  if (!s.prompt.trim() && projectLook !== p.look)
    warn.push('已从自动原文中略去全片的日夜过渡。需要天色变化时，请写入本镜英文动作。')
  const hints = rules.filter(([k]) => k.test(visual + ' ' + projectLook)).map(([, a]) => a)
  const describe = cjk.test(visual) ? hints.join(' ') : visual
  if (cjk.test(visual)) warn.push('本地规则只提取已识别的动作与场景，建议交给接入的 AI 补齐英文画面。')
  if (!describe) warn.push('画面缺少具体动作，请在英文画面栏补充，或让 AI 扩写。')
  if (readTime(acts.join(' ')) > frames / 24 + 0.35) warn.push('对白偏长，建议延长镜头或拆成两镜。')
  if (audio.length > 0 && speaking.size !== audio.length)
    warn.push('音色数量与说话人数量不同，请核对参考顺序。')
  if (/竖|举|抬/.test(s.description) && /指|手/.test(s.description) && acts.length > 1)
    warn.push('检查首帧中手是否已经抬起，动作应晚于提问。')
  const anchors = cutReferences(p, s)
  if (anchors.some((x) => x.stale)) warn.push('接戏参考的来源版本或剪点已改变，请复核后再拍。')
  const expression = s.description + ' ' + s.english
  const smile = /笑|smil|grin/i.test(expression)
  const audible = (text: string) =>
    /笑出声|出声笑|大笑|笑声|咯咯|哈哈|放声笑|轻笑一声|\b(laugh\w*|chuckl\w*|giggl\w*)\b/i.test(
      text.replace(
        /(?:no|without|never|not|silent(?:ly)?)\s+(?:(?:any|audible|added)\s+)*(?:laugh\w*|chuckl\w*|giggl\w*)/gi,
        '',
      ),
    )
  const quiet =
    /无声|不出声|不笑出声|(?:没有|不发出|不要|无)笑声|笑而不语|silent(?:ly)? (?:smil|laugh)/i.test(expression)
  const laugh = audible(expression) && !quiet
  if (quiet && audible(s.english)) warn.push('英文画面仍可能要求出声笑，请和无声表情的要求核对。')
  if (smile && s.prompt.trim()) {
    if (!laugh && audible(s.prompt))
      warn.push('手写原文可能仍有笑声指令，请核对画面与声音两段，避免无声微笑变成出声笑。')
    else if (!/laugh|giggl|chuckl|silent|no vocal/i.test(s.prompt))
      warn.push('笑的声音意图未写清，区分无声表情和有意的笑声。')
  }
  const match = roles.map((role) => {
    const person = motion?.people.find((v) => v.role === role)
    const id = person ? person.portrait : cast.find((c) => c.role === role)?.portrait?.id
    return pics.findIndex((a) => (motion || !a.cutSource) && a.id === id)
  })
  const performance = s.modeSource && s.mode === 'reference' && hasPerformers(s) && !motion
  // V3 stills are ordered by role. Dialogue may put the second actor first in
  // the subject list. A confirmed portrait or a special-purpose slot takes priority.
  const imageOrder = [...new Set([...(s.roles || []), ...roles])]
  const portraits = roles.map((role) => imageOrder.indexOf(role) * 2)
  const paired =
    performance &&
    !bind.first &&
    !bind.last &&
    !s.tuning?.pins?.length &&
    [1, 2].includes(roles.length) &&
    pics.length === roles.length * 3 &&
    pics.length === bind.extras.length &&
    !pics.some((a) => a.cutSource) &&
    match.every((pic, i) => pic < 0 || pic === portraits[i])
  if (paired) match.splice(0, match.length, ...portraits)
  const available = pics
    .map((_, i) => i)
    .filter(
      (i) =>
        !match.includes(i) &&
        !s.tuning?.pins?.some((k) => k.image === pics[i].id) &&
        !pics[i].cutSource &&
        pics[i].id !== bind.last &&
        (!motion || pics[i].id !== bind.first),
    )
  const definitions = Array.from(
    { length: Math.max(1, roles.length || available.length, audio.length) },
    (_, i) => {
      const pic = (match[i] ?? -1) >= 0 ? match[i] : motion ? undefined : available.shift()
      const person = motion?.people.find((p) => p.role === roles[i])
      const n = i + 1
      const ref =
        s.mode === 'frames'
          ? 'the supplied frame'
          : pic !== undefined
            ? '<Picture ' + (pic + 1) + '>'
            : motion
              ? 'the action video'
              : 'the same scene'
      const assigned = bind.voices.find((v) => v.role === roles[i])
      const ai = audio.findIndex((a) => a?.id === assigned?.audio)
      const voice =
        ai >= 0
          ? ' Use <Audio ' +
            (ai + 1) +
            '> only for this speaker’s natural timbre and accent, never its words.'
          : ''
      return (
        '<Subject ' +
        n +
        '> (S' +
        n +
        ') is the ' +
        (speaking.has(roles[i]) ? 'speaker' : roles[i] ? 'silent subject' : 'subject') +
        ' from ' +
        ref +
        '.' +
        (person?.appearance ? ' ' + person.appearance + ' ' : '') +
        voice
      )
    },
  )
  if (s.mode === 'frames') definitions.splice(Math.max(roles.length, 1))
  if (motion && bind.first)
    definitions.push('Use <Picture 1> for the opening composition and initial positions only.')
  if (paired) {
    portraits.forEach((pic, i) =>
      definitions.push(
        `For <Subject ${i + 1}> keep the face, hair and wardrobe of <Picture ${pic + 1}>. Take only the gaze and natural bearing from <Picture ${pic + 2}>.`,
      ),
    )
    definitions.push(
      roles.length === 1
        ? 'Use <Picture 3> for the setting, props and light.'
        : 'Use <Picture 5> for positions and props and <Picture 6> for the setting and light.',
    )
    available.length = 0
  }
  if (s.mode === 'reference')
    pics.forEach((pic, i) => {
      if (!pic.cutSource || pic.id === bind.last) return
      const tag = '<Picture ' + (i + 1) + '>'
      definitions.push(
        'Use ' +
          tag +
          ' as a continuity reference for screen positions, gaze, lighting, prop shape and grip. Continue the action from its current state without repeating a completed gesture.',
      )
      if (s.prompt.trim() && !s.prompt.includes(tag))
        warn.push('手写原文中未引用接戏图 ' + tag + '，请核对位置和用途。')
    })
  if (s.mode === 'reference' && roles.length)
    for (const i of available)
      if (pics[i]?.id !== bind.last)
        definitions.push('Use <Picture ' + (i + 1) + '> for composition, lighting and spatial continuity.')
  if (s.mode === 'reference' && bind.last && !s.tuning?.pins?.some((k) => k.image === bind.last)) {
    definitions.push(
      'Use <Picture ' +
        pics.length +
        '> as the intended final composition, preserving the identities of the subjects.',
    )
  }
  input
    .filter((a) => a?.kind === 'video')
    .forEach((v, i) =>
      definitions.push(
        'Use <Video ' +
          (i + 1) +
          '>' +
          (motion?.guide === v.id
            ? ' as the exact forward choreography, timing, trajectory and camera path. Keep the same performer in each outfit through crossings and occlusions.'
            : ' for movement and continuity.'),
      ),
    )
  if (motion?.wide)
    definitions.push(
      'Keep distant figures distinct, at their original scale with readable silhouettes and continuous limbs.',
    )
  const look =
    styles[s.style] +
    (projectLook && !cjk.test(projectLook) ? ' ' + projectLook : '') +
    (p.art?.style.video ? ' ' + p.art.style.video : '')
  const summary = describe || 'A quiet moment with one clear intention and a single natural action.'
  const blocking = motion ? actionPrompt(motion) : fightBlocking(visual)
  const plan = delivery({ ...s, seconds: frames / 24 })
  if (!s.prompt.trim() && plan.spare > 1.5)
    warn.push('台词短，余量较长。给停顿设计一个具体反应，或在剪辑时收紧。')
  const design = stage(s, roles, plan.beats, frames / 24)
  const overlap = plan.beats.some((_, i) => handoff(s, i, plan.beats))
  const timing = plan.beats.map(({ text, role, at, turn }, i) => {
    const person = roles.indexOf(role || bind.voices[0]?.role || 'S1') + 1
    const words = text.replace(/[<>]/g, '')
    const deliveryNote = handoff(s, i, plan.beats)
      ? 'cuts in briefly over the preceding final syllable'
      : /[?？]$/.test(words)
        ? 'asks, watching for the answer'
        : turn
          ? 'answers in response to the last speaker'
          : 'speaks in a conversational register'
    return (
      'Around ' +
      at.toFixed(1) +
      (overlap ? 's <Subject ' : 's only <Subject ') +
      person +
      '> (S' +
      person +
      ') ' +
      deliveryNote +
      ' <d>[Chinese] ' +
      words +
      '</d>.' +
      (!overlap && words.length <= 10 && /[,，]/.test(words)
        ? ' Carry the short address and its continuation in one breath.'
        : '')
    )
  })
  const silence =
    'The subject remains completely silent with lips naturally closed, no dialogue, no narration, no vocal sounds.'
  const action =
    /(?:竖起|举起|伸出)(?:一根)?(?:食指|手指)/.test(s.description) && acts.length > 1
      ? 'Keep both hands below the frame during the question. Only after it ends does the listener raise a single index finger.'
      : ''
  const cut = /接吻|亲吻|相拥/.test(s.description)
    ? 'Hold eye contact first, tilt in complementary directions, slowly approach, then draw back. Pull to a medium shot, keeping both profiles distinct.'
    : ''
  const body = [
    definitions.join('\n'),
    summary,
    (s.modeSource
      ? 'Preserve exact identity, age, face, eye color, hair, real skin texture, wardrobe and screen direction. '
      : 'Preserve exact identity, age, face, dark irises, hair, real skin texture, wardrobe, screen direction and light. ') +
      look +
      (performance && !changesTime(visual)
        ? ' Keep one consistent time of day and exposure throughout.'
        : ''),
    '[Shot 1] 0.0-' +
      (frames / 24).toFixed(2) +
      's. One continuous take. ' +
      summary +
      ' ' +
      (p.art && s.art?.video ? s.art.video + ' ' : '') +
      (design ? design + ' ' : '') +
      (performance && !design
        ? 'Let the gaze respond to the action. Keep weight shifts grounded and let movement settle naturally. '
        : '') +
      (blocking ? blocking + ' ' : '') +
      [cueText(s), pinText(p, s)]
        .filter(Boolean)
        .map((t) => t + ' ')
        .join('') +
      action +
      ' ' +
      cut +
      ' ' +
      (timing.join(' ') || (laugh ? 'No spoken words or narration.' : silence)) +
      (laugh
        ? ' Keep the requested laugh natural and synchronized to the visible breath.'
        : smile
          ? ' Express the smile through the eyes and cheeks only, without audible laughter or added vocalizations.'
          : '') +
      (overlap
        ? ' Overlap voices only at the marked interruption. Keep each mouth synced to its own line.'
        : speaking.size > 1
          ? ' Only the speaker articulates. Let the listener register the words with a change in gaze before answering. No overlap.'
          : '') +
      (motion
        ? ' Match each initiation, contact, reaction and recovery in order, with continuous weight transfer. No added freeze, reverse, cut or overlay.'
        : (acts.length || !s.modeSource ? ' Follow the physical action through the end of the line.' : '') +
          ' Leave a short editing handle without holding a pose. Keep the image free of overlays and writing.'),
    (acts.length ? 'Intimate synchronized natural Mandarin, unforced pacing and distinct voices. ' : '') +
      'Quiet location ambience, subtle wind and cloth.',
    'N/A',
  ]
  const reference = s.mode === 'reference'
  const align =
    s.mode !== 'frames'
      ? ''
      : pics.length < 2
        ? 'Use <Picture 1> as the full opening frame of [Shot 1] at 0.00 seconds.\n\n'
        : 'Align Picture 1 with the opening of Shot 1 at 0.00 seconds and Picture 2 with its end at ' +
          (frames / 24).toFixed(2) +
          ' seconds.\n\n'
  const values = reference ? body : [body[3] + ' ' + body[2], ...body.slice(4)]
  const prompt = s.prompt.trim()
    ? s.prompt.replace(/\r\n?/g, '\n')
    : align + (reference ? headings : baseHeadings).map((h, i) => h + ':\n' + values[i]).join('\n\n')
  if (s.prompt.trim() && !reference && prompt.includes('subject_definitions:'))
    warn.push('保留旧版六段原文。切回自动编排可对照基础三段。')
  if (s.prompt.trim() && s.tuning?.cues?.length)
    warn.push('已锁定原文，动作点只用于审片，请手工核对提示时间。')
  if (
    !prompt
      .split('||')
      .every(
        (part) =>
          headings.every((h) => part.includes(h + ':')) ||
          (!reference && baseHeadings.every((h) => part.includes(h + ':'))),
      ) ||
    cjk.test(prompt.replace(/<d>.*?<\/d>/gs, ''))
  )
    warn.push(
      '手写提示词需有' +
        (reference ? '多参考六段' : '基础三段或旧版六段') +
        '英文，中文对白放入 <d>[Chinese] …</d>。',
    )
  return { prompt, warn }
}
export const authorBrief =
  'Write an original short film from the user idea. Output a single JSON object {title,script,look,shots:[{title,description,english,roles,dialogue,seconds}]}. Include a roles array of visible character names per shot. Use Chinese for title, script, description and one dialogue line per speaker with name：words. Use cinematic English only for look and english. Keep look limited to shared visual style. Describe time of day, exact blocking and natural cause and effect within each shot. 3 to 8 shots of 3 to 10 seconds. One action per shot. No music. ' +
  'For realistic close-ups optionally add acting with intent in Chinese, scale (close/medium/wide), skin (natural/dry/sweat/rain), blocking and light in English, beats [{role,line,word,gaze,action,exit}]. Use the reacting role, one-based dialogue line, exact trigger word, and short English actions. Omit line and word for silent actions, use at in seconds. Never repeat dialogue in actions. ' +
  guide.map((g) => g.join(' ')).join(' ')
