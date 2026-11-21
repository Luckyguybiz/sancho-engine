// The standard of a cartoon of the block world: every rule a finished video is held to, in one place. A rule has its
// numbers, where they come from (a measure of a reference cartoon, or the owner's words with their date), and the check
// that holds it. The checks of a plan (render-blocky --check), of a finished file (the measure of motion) and of the
// sound (the master) read their numbers from here and from nowhere else; a video cannot be made final while a rule is
// missed, unless the plan names the miss in `accept` with its reason.
//
// Units: seconds, studs (a hero of the block world is 5 studs tall), shares 0-1, words a minute.

export interface Rule {
  /** the key of the rule: what a miss is called in a check and in `accept` */
  id: string;
  /** what is measured, in the words of a report */
  what: string;
  /** the numbers of the rule */
  n: Record<string, number>;
  /** the norm in words, for a report */
  norm: string;
  /** what the reference shows by the same measure, when it was measured */
  ref?: string;
  /** where the rule comes from */
  source: string;
  /** what holds it: `plan` (render-blocky --check, before a frame is drawn), `file` (the finished video), `sound` (the
   *  master), `stager` (the plan cannot be built), `voice` (the order of the takes), `script` (the script as data,
   *  before anything is staged) */
  check: 'plan' | 'file' | 'sound' | 'stager' | 'voice' | 'script' | 'series';
}

const NIKITA_V4 = 'слова Никиты 20.11.2026 о версии 4';
const NIKITA_ACT1 = 'слова Никиты 20.11.2026 об акте 1';
const CHAPAPA = 'замер референса Chapapa «JJ Comes To School», 600 с (19.11.2026)';
const MSTOONS = 'замер референса MSToons AtrWORlBZ5g по субтитрам (20.11.2026)';

export const STANDARD: readonly Rule[] = [
  // ---- the picture as a whole: the measure of motion of a finished file
  { id: 'cuts', what: 'склеек в минуту', n: { min: 30 }, norm: 'от 30', ref: '33', source: `${CHAPAPA}; ${NIKITA_V4}: «динамику нужно чуть улучшить»`, check: 'file' },
  { id: 'shot median', what: 'длина плана, медиана', n: { max: 1.8 }, norm: 'до 1,8 с', ref: '1,5 с', source: CHAPAPA, check: 'file' },
  { id: 'shot p90', what: '90% планов короче', n: { max: 3.5 }, norm: '3,5 с', ref: '3,5 с', source: CHAPAPA, check: 'file' },
  { id: 'change', what: 'изменение кадра за 0,25 с, медиана (0-255)', n: { min: 10 }, norm: 'от 10', ref: '13,7', source: CHAPAPA, check: 'file' },
  { id: 'still picture', what: 'неподвижных участков от 1 с', n: { perMin: 1, max: 2 }, norm: 'не чаще раза в минуту, до 2 с', ref: '11 за 10 минут, до 3 с', source: CHAPAPA, check: 'file' },
  // ---- the world and the bodies
  { id: 'wall', what: 'часть тела в блоке', n: { depth: 0.25 }, norm: 'не глубже 0,25 стада', source: `${NIKITA_V4}: «персонаж проходит через дом фикси»`, check: 'plan' },
  { id: 'slide', what: 'ступня едет по земле', n: { studs: 0.2, share: 0.05 }, norm: 'до 0,2 стада на ногу или до 5% пути', source: `${NIKITA_V4}: «персонажи должны качественно ходить нормально»`, check: 'plan' },
  { id: 'pause', what: 'в плане ничего не происходит', n: { seconds: 1 }, norm: 'не дольше 1 с', source: `${NIKITA_V4}: «чтобы не было некачественной динамики, задержек каких-то»`, check: 'plan' },
  { id: 'blocked', what: 'героя плана закрывает чужое тело', n: { seconds: 0.4, share: 0.75 }, norm: 'не дольше 0,4 с', source: 'просмотр вторых ракурсов акта 1 версии 2 (20.11.2026): объектив, который сборщик ставит сам, трижды встал за чужой спиной или в чужом теле', check: 'plan' },
  { id: 'hand', what: 'лицо героя плана закрыто рукой или предметом', n: { share: 0.1, seconds: 0.15 }, norm: 'не больше 10% лица, не дольше 0,15 с', source: 'слова Никиты 20.11.2026 об акте 1 версии 2: «рука чтобы не перекрывал голову»', check: 'plan' },
  { id: 'headroom', what: 'глаза героя плана выходят за верх кадра', n: { share: 0.02, seconds: 0.15, face: 0.1, close: 0.18, push: 0.08 }, norm: 'не дольше 0,15 с (макушку крупный план резать может, глаза нет)', source: 'просмотр акта 1 версии 2 и решение координатора 20.11.2026: в плане лица прыжок выносит голову за кадр', check: 'plan' },
  { id: 'stride', what: 'шаг рвётся на склейке', n: { speed: 3, share: 0.5 }, norm: 'идущий через склейку идёт дальше тем же шагом', source: 'решение координатора 20.11.2026: после разреза плана на ходу герой начинал шаг заново, это заметный рывок', check: 'plan' },
  { id: 'words', what: 'надписи рукой самой игры', n: {}, norm: 'шрифт, полоса и часы игры из её архива; цвета слов из палитры чата игры', source: 'слова Никиты 20.11.2026 о плашке счётчика: «улучши и переработай все подобные ии штуки, сделай качественно без ии шрифтов и паттернов»', check: 'plan' },
  { id: 'effects', what: 'у действия из карты есть эффект игры', n: { share: 1 }, norm: 'у каждого (бег, волочение, приземление, еда, копание, сильная эмоция)', source: 'слова Никиты 20.11.2026: «Надо ещё эффекты добавить… когда тянет его чтобы от земли эффекты были. Эффекты когда кушает. Все из майнкрафта эффекты»', check: 'plan' },
  { id: 'fx source', what: 'источник картинки каждой частицы', n: {}, norm: 'текстуры установленной игры (частицы, блоки, предметы)', source: 'слова Никиты 20.11.2026: «Все из майнкрафта эффекты»; самодельных и нарисованных эффектов нет', check: 'plan' },
  { id: 'fx rate', what: 'эффектов в минуту', n: {}, norm: 'справочно', source: 'слова Никиты 20.11.2026: «в целом добавить побольше их»', check: 'plan' },
  { id: 'idle', what: 'герой в кадре без дела', n: { seconds: 1.5 }, norm: 'не дольше 1,5 с', source: `${NIKITA_V4}: «задержек каких-то»`, check: 'plan' },
  { id: 'split', what: 'план с репликой длиннее', n: { max: 2.6, piece: 0.8 }, norm: '2,6 с режется вторым ракурсом на слове', source: 'расчёт по акту 1 версии 2 (20.11.2026): планы держат реплику целиком, и ролик давал 27 склеек в минуту и медиану 2,0 с; с разрезом планов длиннее 2,6 с выходит около 35 склеек и медиана 1,7 с', check: 'stager' },
  { id: 'top walk', what: 'идущий или бегущий снят сверху', n: { degrees: 58 }, norm: 'не круче 58 градусов', source: 'замечание координатора к пилоту 20.11.2026: сверху бегущий выглядит лежащим', check: 'stager' },
  // ---- the speech
  { id: 'wpm', what: 'слов в минуту по ролику', n: { min: 70 }, norm: 'от 70', ref: '64', source: `${NIKITA_ACT1}: «темп озвучки и контекста будто маленький»; ${MSTOONS}`, check: 'plan' },
  { id: 'wpm minute', what: 'слов в каждой полной минуте', n: { min: 55 }, norm: 'от 55', ref: 'от 52 до 83', source: MSTOONS, check: 'plan' },
  { id: 'speech', what: 'речь занимает времени', n: { min: 0.6 }, norm: 'от 60%', source: `${NIKITA_ACT1}: «темп озвучки»; поручение координатора 20.11.2026`, check: 'plan' },
  { id: 'silence', what: 'без голоса подряд', n: { max: 2.5 }, norm: 'не дольше 2,5 с', source: `${NIKITA_ACT1}: «есть ещё тихие места»`, check: 'plan' },
  { id: 'late', what: 'реплика начинается после склейки или после прежней реплики', n: { cut: 0.2, line: 0.25 }, norm: 'не позже 0,2 с от склейки, 0,25 с между репликами', source: 'поручение координатора 20.11.2026 (темп диалога)', check: 'plan' },
  { id: 'pace', what: 'темп дубля, букв в секунду (реплики от 15 букв)', n: { min: 11, letters: 15, median: 8.3 }, norm: 'справочно: быстрейший из двух дублей', ref: 'медиана серии 8,3', source: 'поручение координатора 20.11.2026: голос не ускоряем (правило Никиты), медленный дубль (ниже 11) перезаказывается один раз, остаётся быстрейший; 11 букв в секунду эти голоса не дают, поэтому без отказа', check: 'voice' },
  // ---- what a shot holds
  { id: 'empty', what: 'пустой план', n: { reaction: 1.0, voice: 0.15, thing: 0.3 }, norm: 'в плане реплика, голосовая реакция или действие тела (предмета) со звуком; лицо без реплики только реакцией до 1,0 с со сменой выражения и звуком', source: `${NIKITA_ACT1}: «тихие места, где просто показывается лицо, и ничего не происходит»`, check: 'plan' },
  { id: 'faces', what: 'крупных и по грудь планов', n: { max: 0.35, head: 0.475 }, norm: 'не больше 35% планов', source: `${NIKITA_ACT1}: «просто показывается лицо»; замер акта 1: 52% планов`, check: 'plan' },
  { id: 'face pair', what: 'два плана лица подряд, один без реплики', n: {}, norm: 'нельзя', source: 'поручение координатора 20.11.2026', check: 'plan' },
  { id: 'hang', what: 'реплика длиннее 2 с на неподвижном лице', n: { line: 2 }, norm: 'жест, шаг, поворот или перебивка', source: `${NIKITA_ACT1}: «ничего не происходит»`, check: 'plan' },
  // ---- the bodies in motion: the energy of a pose is how fast the fastest part of a body goes, studs a second, as the
  // mean over half a second, by what the plan makes the body do (the life of the pauses, breathing and a blink, is not
  // counted). Under `still.energy` a body stands; a gesture is a mean over `gesture`; a step or a jump goes over
  // `action.energy`. The thresholds are set on act 1 of «LOVE CURSE WEDDING» (20.11.2026), the video the owner called
  // short of motion: its actors stand 25-34% of their time on the screen, twenty times longer than a second in a row
  { id: 'still', what: 'актёр в кадре неподвижен', n: { share: 0.1, window: 0.5, energy: 0.15 }, norm: 'не больше 10% своего экранного времени', source: `${NIKITA_ACT1}: «не хватает движений в целом»`, check: 'plan' },
  { id: 'frozen', what: 'актёр в кадре неподвижен подряд', n: { max: 1 }, norm: 'не дольше 1 с', source: `${NIKITA_ACT1}: «не хватает движений в целом»`, check: 'plan' },
  { id: 'action', what: 'средние и общие планы с телом в действии', n: { min: 0.45, energy: 2.0, gesture: 1.0, share: 0.4 }, norm: 'не меньше 45% планов', source: `${NIKITA_ACT1}: «не хватает движений»; у Chapapa всё держится на действии`, check: 'plan' },
  // ---- the sound
  { id: 'sound', what: 'источник каждого звука', n: {}, norm: 'каталог лицензий, установленная игра или дубль голоса', source: `${NIKITA_V4}: «не было ии звуков»`, check: 'plan' },
  // (the owner's «every minute or minute and a half» is held as the longest a piece may last; the script changes the
  // music with the picture, every 20-45 s, so the shortest a piece may last is the script's own «every 20-30 s»)
  { id: 'music', what: 'музыка меняется', n: { min: 45, max: 90 }, norm: 'кусок от 45 до 90 с, смена на склейке; хук и хвост короче', source: `${NIKITA_V4}: «музыка ... менялась каждую минуту-полторы»; решение координатора 20.11.2026`, check: 'plan' },
  { id: 'place finished', what: 'место закончено', n: { sides: 8 }, norm: 'постройки доделаны со всех сторон и сверху, вокруг окружение; у места лежит лист обхода с 8 сторон, сверху и изнутри', source: 'слова Никиты 21.11.2026: «одна сторона дома недоделана… плейс весь в целом не доработан был. Нужно, чтобы всё было доработано красиво»', check: 'series' },
  { id: 'music loop', what: 'трек музыки по кругу', n: {}, norm: 'кусок не длиннее своего трека от точки старта: петли нет', source: 'замер координатора 20.11.2026: пьеса кончилась раньше куска и началась заново', check: 'plan' },
  { id: 'music quiet', what: 'музыка молчит', n: { max: 1 }, norm: 'не дольше 1 с вне тишин, названных сценарием', source: 'замер координатора 20.11.2026: 3,6 с без музыки под двумя репликами', check: 'plan' },
  { id: 'air', what: 'музыке дан воздух', n: { min: 1.5, near: 2 }, norm: 'на каждой смене трека и на обрыве акта от 1,5 с без речи', source: 'решение координатора 20.11.2026: речь занимает почти всё время, музыка всё время приглушена и её смены не слышны', check: 'plan' },
  { id: 'loudness', what: 'громкость ролика', n: { lufs: -14, tol: 0.5 }, norm: '-14 LUFS ±0,5', source: 'поручение координатора 20.11.2026 (норма YouTube)', check: 'sound' },
  { id: 'peak', what: 'истинный пик', n: { max: -1 }, norm: 'не выше -1 дБ', source: 'поручение координатора 20.11.2026', check: 'sound' },
  { id: 'voice speed', what: 'скорость голоса', n: { speed: 1 }, norm: 'дубль не ускоряется', source: 'правило Никиты (C2)', check: 'voice' },
  // ---- the script, before anything is staged (the same norms of the speech are held to its words and its seconds)
  { id: 'script hook', what: 'хук в начале ролика', n: { seconds: 12 }, norm: 'первые 12 с: самая громкая сцена с репликой и вопросом', source: 'слова Никиты 20.11.2026: «хук должен быть, и психологические хуки во всем видео»', check: 'script' },
  { id: 'script cliff', what: 'обрыв в конце акта', n: {}, norm: 'у каждого акта, кроме последнего', source: 'слова Никиты 20.11.2026: «психологические хуки во всем видео»; обрывы стоят там, где YouTube ставит рекламу', check: 'script' },
  { id: 'script scene', what: 'смена рисунка (место, гэг, музыка)', n: { max: 45, typical: 30 }, norm: 'каждые 20-30 с, сцена не дольше 45 с', source: 'сценарий 20.11.2026, крючок 6; замер референса: ни одна сцена не длится дольше 45 с', check: 'script' },
  { id: 'script voice', what: 'голос в каждом шаге', n: {}, norm: 'реплика или голосовая реакция; тишину называет сценарий', source: `${NIKITA_ACT1}: «есть ещё тихие места»`, check: 'script' },
];

const BY_ID = new Map(STANDARD.map((r) => [r.id, r]));
/** the rule of a key; a key the standard does not have is an error of the code, not of a video */
export function rule(id: string): Rule {
  const r = BY_ID.get(id);
  if (!r) throw new Error(`в стандарте нет правила «${id}»`);
  return r;
}
/** the numbers of a rule */
export const norm = (id: string): Record<string, number> => rule(id).n;

export interface Measured { id: string; value: string; ok: boolean | null }
/** The table of a report: every rule, its norm, the reference, what the episode shows (null: not measured here). */
export function standardTable(measured: readonly Measured[], o: { only?: Rule['check'][] } = {}): string {
  const by = new Map(measured.map((m) => [m.id, m]));
  const rows = STANDARD.filter((r) => !o.only || o.only.includes(r.check)).map((r) => {
    const m = by.get(r.id);
    return `| ${r.what} | ${r.norm} | ${r.ref ?? ''} | ${m ? m.value : 'не измерено'} | ${m ? (m.ok === null ? '' : m.ok ? 'да' : 'НЕТ') : ''} |`;
  });
  return ['| Мерка | Норма | Референс | Эпизод | Выполнено |', '|---|---|---|---|---|', ...rows].join('\n');
}
