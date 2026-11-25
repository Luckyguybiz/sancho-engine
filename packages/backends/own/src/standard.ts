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
const NIKITA_EP2 = 'слова Никиты 22.11.2026 о втором ролике';

export const STANDARD: readonly Rule[] = [
  // ---- the picture as a whole: the measure of motion of a finished file
  { id: 'cuts', what: 'склеек в минуту', n: { min: 30 }, norm: 'от 30', ref: '33', source: `${CHAPAPA}; ${NIKITA_V4}: «динамику нужно чуть улучшить»`, check: 'file' },
  { id: 'shot median', what: 'длина плана, медиана', n: { max: 1.8 }, norm: 'до 1,8 с', ref: '1,5 с', source: CHAPAPA, check: 'file' },
  { id: 'shot p90', what: '90% планов короче', n: { max: 3.5 }, norm: '3,5 с', ref: '3,5 с', source: CHAPAPA, check: 'file' },
  { id: 'change', what: 'изменение кадра за 0,25 с, медиана (0-255)', n: { min: 10 }, norm: 'от 10', ref: '13,7', source: CHAPAPA, check: 'file' },
  { id: 'still picture', what: 'неподвижных участков от 1 с', n: { perMin: 1, max: 2 }, norm: 'не чаще раза в минуту, до 2 с', ref: '11 за 10 минут, до 3 с', source: CHAPAPA, check: 'file' },
  // ---- the world and the bodies
  { id: 'wall', what: 'часть тела в блоке или предмете места, предмет в движении в блоке, объектив в блоке или предмете', n: { depth: 0.25 }, norm: 'не глубже 0,25 стада; двери, створки, люки, шторы и предметы места тоже твёрдые; объектив ни в чём не стоит', source: `${NIKITA_V4}: «персонаж проходит через дом фикси»; ${NIKITA_EP2}: «между блоков проходит» (2:15, дверь), «она просто в блоке врезается» (0:46, табличка)`, check: 'plan' },
  { id: 'slide', what: 'ступня едет по земле', n: { studs: 0.2, share: 0.05 }, norm: 'до 0,2 стада на ногу или до 5% пути', source: `${NIKITA_V4}: «персонажи должны качественно ходить нормально»`, check: 'plan' },
  { id: 'pause', what: 'в плане ничего не происходит', n: { seconds: 1 }, norm: 'не дольше 1 с', source: `${NIKITA_V4}: «чтобы не было некачественной динамики, задержек каких-то»`, check: 'plan' },
  { id: 'blocked', what: 'героя плана закрывает чужое тело', n: { seconds: 0.4, share: 0.75 }, norm: 'не дольше 0,4 с', source: 'просмотр вторых ракурсов акта 1 версии 2 (20.11.2026): объектив, который сборщик ставит сам, трижды встал за чужой спиной или в чужом теле', check: 'plan' },
  { id: 'hand', what: 'лицо героя плана закрыто рукой или предметом', n: { share: 0.1, seconds: 0.15 }, norm: 'не больше 10% лица, не дольше 0,15 с', source: 'слова Никиты 20.11.2026 об акте 1 версии 2: «рука чтобы не перекрывал голову»', check: 'plan' },
  { id: 'fore', what: 'передний план закрывает кадр', n: { share: 0.33, seconds: 0.4, way: 0.8 }, norm: 'чужое тело или блок перед героем плана (ближе 0,8 пути до его головы, не пол) закрывают не больше трети кадра дольше 0,4 с', source: 'слова Никиты 23.11.2026 об эпизоде 1: «камеры в спину что-то закрывает»; просмотр кусков 4K 24.11.2026: планы через плечо, где спина или рука другого героя занимает полкадра, и планы за столбом', check: 'plan' },
  { id: 'veil', what: 'голова героя плана за блоком', n: { seconds: 0.4 }, norm: 'голова героя плана в кадре не за блоком (столб, стена, дерево) дольше 0,4 с', source: 'просмотр куска 4K эпизода 1 (24.11.2026): лицо сестры на плане лица целиком за деревянным столбом, видна только рука', check: 'plan' },
  { id: 'headroom', what: 'глаза героя плана выходят за верх кадра', n: { share: 0.02, seconds: 0.15, face: 0.1, close: 0.18, push: 0.08 }, norm: 'не дольше 0,15 с (макушку крупный план резать может, глаза нет)', source: 'просмотр акта 1 версии 2 и решение координатора 20.11.2026: в плане лица прыжок выносит голову за кадр', check: 'plan' },
  { id: 'stride', what: 'шаг рвётся на склейке', n: { speed: 3, share: 0.5 }, norm: 'идущий через склейку идёт дальше тем же шагом', source: 'решение координатора 20.11.2026: после разреза плана на ходу герой начинал шаг заново, это заметный рывок', check: 'plan' },
  { id: 'words', what: 'шрифт слов серии', n: {}, norm: 'буквы шрифта серии из страницы библиотеки (fonts/words.json), не пиксельные; белый контур, тёмная обводка и тень есть; цвет говорящего из палитры серии; полоса и часы плашек игровые', source: `слова Никиты 20.11.2026 о плашке счётчика: «сделай качественно без ии шрифтов и паттернов»; ${NIKITA_EP2}: «шрифт попробуй сделать как у референса»; решение координатора 22.11.2026 по Maizen: Arial Rounded MT Bold, цвет говорящего, толстый белый контур, тонкая тёмная обводка, мягкая тень`, check: 'plan' },
  { id: 'effects', what: 'у действия из карты есть эффект игры', n: { share: 1 }, norm: 'у каждого (бег, волочение, приземление, еда, копание, сильная эмоция)', source: 'слова Никиты 20.11.2026: «Надо ещё эффекты добавить… когда тянет его чтобы от земли эффекты были. Эффекты когда кушает. Все из майнкрафта эффекты»', check: 'plan' },
  { id: 'fx source', what: 'источник картинки каждой частицы', n: {}, norm: 'текстуры установленной игры (частицы, блоки, предметы); значки в облачке над головой (emote) рисует движок, в игре таких нет', source: 'слова Никиты 20.11.2026: «Все из майнкрафта эффекты»; самодельных и нарисованных эффектов нет', check: 'plan' },
  { id: 'fx rate', what: 'эффектов в минуту', n: {}, norm: 'справочно', source: 'слова Никиты 20.11.2026: «в целом добавить побольше их»', check: 'plan' },
  { id: 'idle', what: 'герой в кадре без дела', n: { seconds: 1.5 }, norm: 'не дольше 1,5 с', source: `${NIKITA_V4}: «задержек каких-то»`, check: 'plan' },
  { id: 'split', what: 'план с репликой длиннее', n: { max: 2.6, piece: 0.8 }, norm: '2,6 с режется вторым ракурсом на слове', source: 'расчёт по акту 1 версии 2 (20.11.2026): планы держат реплику целиком, и ролик давал 27 склеек в минуту и медиану 2,0 с; с разрезом планов длиннее 2,6 с выходит около 35 склеек и медиана 1,7 с', check: 'stager' },
  { id: 'top walk', what: 'идущий или бегущий снят сверху', n: { degrees: 58 }, norm: 'не круче 58 градусов', source: 'замечание координатора к пилоту 20.11.2026: сверху бегущий выглядит лежащим', check: 'stager' },
  // ---- the owner's remarks of 22 Nov 2026 about the second film (ADR 0012, decision 53)
  { id: 'mouth', what: 'рот говорящего меняется', n: { least: 2 }, norm: 'пока звучит реплика и лицо в кадре, рисунок рта меняется от 2 раз за секунду речи (по картинкам лиц библиотеки)', source: `${NIKITA_EP2}: «когда говорит некто иногда персонажей, рот не двигается почему-то»; у 13 из 18 выражений рот речи .m2 был рисунком рта покоя`, check: 'plan' },
  { id: 'badge', what: 'плашка срока или счётчика', n: { width: 0.25, face: 0.05, seconds: 0.15 }, norm: 'в верхнем углу, не шире четверти кадра, не закрывает лицо героя плана дольше 0,15 с; две плашки друг под другом', source: `${NIKITA_EP2}: «верхние вот эти надписи Sunset сделать поменьше… они прям полэкрана загораживают»; прежняя плашка: полоса 910 из 1920 точек (47%) по центру, четверть кадра это вдвое меньше и оставляет лицу другую половину верха`, check: 'plan' },
  { id: 'held prop', what: 'предмет в руке', n: { share: 0.6, game: 1.375 }, norm: 'не меньше 0,6 размера предмета в руке игры (0,55 блока, 1,375 стада у героя в 5 стадов) и серединой не в кулаке', source: `${NIKITA_EP2}: «гарлик… на 24 секунде он просто внутри руки… Взаимодействие странное с предметами»; размер по модели item/generated игры (thirdperson_righthand 0,55)`, check: 'plan' },
  // ---- the owner's and the manager's notes of 25 Nov 2026 (ADR 0014): a thing is held and worn as the game holds it
  { id: 'grip', what: 'предмет в руке не в теле и не за спиной, держится кулаком', n: { depth: 0.1, back: 0.3, reach: 0.15, along: 0.7, seconds: 0.15 }, norm: 'предмет не глубже 0,1 стада (на масштаб героя) в своей голове, теле, ногах, другой руке и в чужой голове; дальний конец не за спиной выше уровня плеч (дальше 0,3 за плоскостью спины); грань предмета не дальше 0,15 от кулака; длинный предмет не вдоль предплечья (|cos| до 0,7); каждое дольше 0,15 с', source: 'заметки владельца и менеджера 25.11.2026: #133 «лопаты не в руках, они в спинах у людей», #134 «лопата не в руке», #135 «у персонажа в голове предмет», #137, #141 «объект опять не в руке»; рука игры держит предмет в 4 px перед рукой, поперёк неё (cos 0,11 у лопаты), и он не касается других частей тела', check: 'plan' },
  { id: 'minecraft hold', what: 'предмет в руке и на голове держится как в игре', n: { at: 0.05, deg: 3, size: 0.1, arm: 18, armTol: 3, seconds: 0.15 }, norm: 'предмет игры стоит там, где его ставит рука игры (преобразование display его модели в кисти игры): не дальше 0,05 стада (на масштаб героя), поворот до 3 градусов, размер игры ±10%; свободная рука с предметом поднята вперёд как в игре (половина своего угла и 18 градусов, ±3); предмет из клеток с углом hand там, где у игры есть свой предмет, это промах библиотеки', source: 'заметки владельца и менеджера 25.11.2026: «Лопату и все предметы должны держать как в майнкрафте»; #38, #133, #134, #141, #144 «предмет не там где нужно он не в кисти как в майнкрафте а в руке»; числа display из архива игры 26.3 (item/handheld, item/generated, block/block), поза руки HumanoidModel ArmPose.ITEM', check: 'plan' },
  { id: 'back', what: 'лицо героя плана и говорящего видно, не со спины', n: { share: 0.5, seconds: 0.8, line: 0.6, scene: 0.2 }, norm: 'голова героя плана в кадре, а лицо не к объективу (дальше 76 градусов) не больше половины кадров плана и не дольше 0,8 с подряд (план короче 1,6 с: половина решает); говорящий в кадре со спины не больше половины своей реплики и не дольше 0,6 с; со спины не больше 20% планов части; объявленный план со спины (cam.back), плечо плана через плечо и герой, снятый по пояс или по ноги, не считаются', source: 'заметки владельца и менеджера 25.11.2026: #57 «камера опять в спину», #76, #81 «кадр в спину», #93 «лица Майки не видно», #106 «герои со спины, непонятно где стоят и куда смотрят», #109 «стоят спиной»', check: 'plan' },
  { id: 'tool', what: 'у действия есть инструмент', n: { seconds: 0.5 }, norm: 'поза, которой нужен предмет (dig: лопата, eat_bite: еда, hold_high, hold_item_forward, hold_out_r: что-нибудь), не дольше 0,5 с без него в руке; надетое на руку не в руке', source: 'заметки владельца и менеджера 25.11.2026: #100 «надо наверное лопату mikey дать», #98, #99 (копает без песка)', check: 'plan' },
  { id: 'establishing', what: 'первый план места', n: { seconds: 2, size: 20 }, norm: 'первое появление места в ролике: общий план (объектив wide или свой с расстоянием от размера главной постройки, без неё от 20 стад) не короче 2 с', source: `${NIKITA_EP2}: «Раскадровка вообще неправильная, и она должна быть эпична, а так нам просто какой-то кусок маленький показывают замка» (0:42)`, check: 'plan' },
  { id: 'gaze', what: 'взгляд героев', n: { degrees: 35, held: 0.3, away: 135, seconds: 0.5, listen: 60, near: 12, after: 1.2, turn: 0.3, lens: 60 }, norm: 'у плана с точкой взгляда голова каждого названного к ней не дальше 35 градусов; слушающий стоя в кадре ближе 12 стад от говорящего повёрнут головой к нему не дальше 60 градусов (дальше 0,5 с промах), остальные слушающие не отвёрнуты больше 135 градусов; говорящий смотрит на ближайшего собеседника, герой плана при этом лицом к объективу не дальше 60 градусов', source: `${NIKITA_EP2}: «два персонажа смотрят вообще в сторону куда-то, в бок, два персонажа вверх» (0:43, кухня); слова Никиты 25.11.2026 о черновике эпизода 1: «персонажи всё время смотрят не в ту сторону»`, check: 'plan' },
  { id: 'tight', what: 'лицо во весь кадр', n: { head: 0.4, fov: 55 }, norm: 'голова героя плана не выше 40% высоты кадра, видны плечи; ближе объектив сам берёт угол шире (до 55 градусов)', source: 'слова Никиты 25.11.2026 о черновике эпизода 1: «планы на лицо слишком близкие бывают» (кусок 2, план 108: лицо Майки во весь кадр)', check: 'plan' },
  { id: 'interaction', what: 'касаний в минуту', n: {}, norm: 'справочно: рука героя на голове, теле или руке другого от 0,2 с, рука на предмете места, который движется, передача из рук в руки', ref: 'эпизод 2: 10,2 (руки на героях 80, на предметах 15, передач 1)', source: `${NIKITA_EP2}: «взаимодействие с персонажами как-то чуть улучшить надо»`, check: 'plan' },
  { id: 'face art', what: 'лица героев', n: {}, norm: 'у каждого выражения каждого героя три рта попарно различаются (от 8% области рта), лицо sick зеленеет от подбородка; мерка packages/assets (libraryFaceArtProblems)', source: `${NIKITA_EP2}: «у Джей Джей на 52 секунде… проблема внизу подбородка», «странная на лице штука» (2:52, Mina)`, check: 'plan' },
  { id: 'mob', what: 'мобы игры', n: {}, norm: 'моб (летучая мышь и другие) из модели игры с её текстурой из textures/entity копии игры, не собран из блоков; мерка packages/assets (mobProblems)', source: `${NIKITA_EP2}: «Это не летучая мышь… Реальные летучие мыши с Майнкрафта должны быть» (1:57)`, check: 'plan' },
  // ---- the speech
  { id: 'wpm', what: 'слов в минуту по ролику', n: { min: 70 }, norm: 'от 70', ref: '64', source: `${NIKITA_ACT1}: «темп озвучки и контекста будто маленький»; ${MSTOONS}`, check: 'plan' },
  { id: 'wpm minute', what: 'слов в каждой полной минуте', n: { min: 55 }, norm: 'от 55', ref: 'от 52 до 83', source: MSTOONS, check: 'plan' },
  { id: 'speech', what: 'речь занимает времени', n: { min: 0.6 }, norm: 'от 60%', source: `${NIKITA_ACT1}: «темп озвучки»; поручение координатора 20.11.2026`, check: 'plan' },
  { id: 'silence', what: 'без голоса подряд', n: { max: 2.5 }, norm: 'не дольше 2,5 с', source: `${NIKITA_ACT1}: «есть ещё тихие места»`, check: 'plan' },
  { id: 'late', what: 'реплика начинается после склейки или после прежней реплики', n: { cut: 0.2, line: 0.25 }, norm: 'не позже 0,2 с от склейки, 0,25 с между репликами', source: 'поручение координатора 20.11.2026 (темп диалога)', check: 'plan' },
  { id: 'pace', what: 'темп дубля, букв в секунду (реплики от 15 букв)', n: { min: 11, letters: 15, median: 8.3 }, norm: 'справочно: быстрейший из двух дублей', ref: 'медиана серии 8,3', source: 'поручение координатора 20.11.2026: голос не ускоряем (правило Никиты), медленный дубль (ниже 11) перезаказывается один раз, остаётся быстрейший; 11 букв в секунду эти голоса не дают, поэтому без отказа', check: 'voice' },
  // ---- what a shot holds
  { id: 'empty', what: 'пустой план, чёрный кадр', n: { reaction: 1.0, voice: 0.15, thing: 0.3, dark: 10, share: 0.95 }, norm: 'в плане реплика, голосовая реакция или действие тела (предмета) со звуком; лицо без реплики только реакцией до 1,0 с со сменой выражения и звуком; чёрного кадра нет, кроме залитого под титром', source: `${NIKITA_ACT1}: «тихие места, где просто показывается лицо, и ничего не происходит»; ${NIKITA_EP2}: «какой-то черный экран убери» (9:16, объектив внутри предмета); чёрный кадр: 95% точек кадра темнее 10 из 255`, check: 'plan' },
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
