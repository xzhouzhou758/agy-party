// 赛狗自定义宠物系统：每人免费领养最多 3 只专属赛宠，支持起名、上传自定义头像/一键同步 Discord 头像/预设形象，以及 6 大性格与专属赛场特性剧本。
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import { db, one, all, run } from './db.ts';
import { HttpError } from './util.ts';
import * as site from './site.ts';
import { processPetAvatar } from './racerender.ts';

export const PET_MAX = 3;
export const PET_NAME_MAX = 10;
export const PET_AVATAR_MAX_BYTES = Math.floor(2.5 * 1024 * 1024);
export const PET_AVATAR_RE = /^p_\d+_[a-f0-9]{8,20}\.png$/;
export const PET_SPRITE_RE = /^dog_[0-9]$/;

const SPRITE_EMOJI = ['🐕', '🐩', '🦮', '🐕‍🦺', '🐺', '🐓', '🐒', '🐖', '🐢', '🦆'] as const;

export type PetTraitId = 'sprint' | 'steady' | 'trickster' | 'glutton' | 'lucky' | 'boss';

export type PetTraitDef = {
  id: PetTraitId;
  name: string;
  emoji: string;
  ability: string;
  tag: string;
  color: string;
  desc: string;
};

export const PET_TRAITS: readonly PetTraitDef[] = [
  {
    id: 'sprint',
    name: '暴走冲锋',
    emoji: '⚡',
    ability: '氮气过载',
    tag: '爆发飙车',
    color: '#f59f00',
    desc: '专属特性「氮气过载」：赛中燃爆尾焰开启极速冲刺狂飙超车，冲刺后伴随短暂引擎过热冒烟，大起大落过山车手感。',
  },
  {
    id: 'steady',
    name: '佛系稳健',
    emoji: '🐢',
    ability: '禅定金钟',
    tag: '免控巡航',
    color: '#12b886',
    desc: '专属特性「禅定金钟」：自带护心气场，首次遭遇打滑/冰冻/倒跑/导弹眩晕时闪出金钟直接化劲免控并顺势平稳提速。',
  },
  {
    id: 'trickster',
    name: '整活戏精',
    emoji: '🎭',
    ability: '顺手牵羊',
    tag: '偷技碰瓷',
    color: '#9c36b5',
    desc: '专属特性「顺手牵羊」：赛中能隔空顺走对手的加速/护盾/魔镜，或戏精假摔碰瓷拉前排急刹；道具赛偏爱传送门、轮盘与魔镜。',
  },
  {
    id: 'glutton',
    name: '干饭吃货',
    emoji: '🍖',
    ability: '暴食反吃',
    tag: '吃陷阱冲',
    color: '#e8590c',
    desc: '专属特性「暴食反吃」：吃到香蕉皮/毒蘑菇/冰霜陷阱时有高概率当场一口炫掉反手暴冲，常规赛还会闻到终点烤肉香绝地狂飙。',
  },
  {
    id: 'lucky',
    name: '锦鲤欧皇',
    emoji: '🍀',
    ability: '欧皇附体',
    tag: '暴击闪避',
    color: '#2b8a3e',
    desc: '专属特性「欧皇附体」：道具赛撞箱易触发黄金暴击升级神装，被导弹锁头时可能触发欧气哑弹，关键时刻踩中彩虹顺风反杀。',
  },
  {
    id: 'boss',
    name: '霸道拆家',
    emoji: '🔥',
    ability: '霸王震波',
    tag: '撞飞拆道',
    color: '#e03131',
    desc: '专属特性「霸王震波」：开启重装红焰霸体碾压冲锋，沿途踩碎赛道陷阱并震飞擦肩对手；道具赛偏爱核弹、UFO 与终极黑洞。',
  },
] as const;

export const PET_TRAIT_MAP: Record<PetTraitId, PetTraitDef> = Object.fromEntries(
  PET_TRAITS.map((t) => [t.id, t]),
) as Record<PetTraitId, PetTraitDef>;

export function isPetTrait(v: unknown): v is PetTraitId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PET_TRAIT_MAP, v);
}

export type TraitDramaKind = 'boost' | 'stumble' | 'clash' | 'reverse' | 'swap' | 'vanish' | 'ko' | 'sweep' | 'void';
export type TraitDramaFx =
  | 'eaten' | 'flee' | 'fly' | 'drop'
  | 'swap' | 'shuffle' | 'reverse' | 'shield' | 'mirror' | 'bomb' | 'bolt' | 'boost' | 'stumble' | 'freeze' | 'magnet'
  | 'rewind' | 'chain' | 'ghost' | 'star' | 'tornado' | 'vampire' | 'ufo' | 'equalize' | 'trait' | 'weather' | 'hotpotato';
export type TraitDramaItem = { title: string; text: string; badge: string; icon?: string; fx?: TraitDramaFx };

// 6 大性格全套 9 幕专属事件剧本（统一使用 {a}/{t} 占位符，自动渲染为玩家与自定义宠物名）
export const TRAIT_DRAMAS: Record<PetTraitId, Record<TraitDramaKind, TraitDramaItem>> = {
  sprint: {
    boost: { title: '氮气过载！', text: '⚡ {a} 火箭脾气上头开启氮气过载，化身残影疯狂超车！', badge: '氮气狂飙', fx: 'boost' },
    stumble: { title: '引擎冒烟！', text: '💨 {a} 冲太猛引擎过热冒黑烟，原地抖着喘了两口气！', badge: '引擎过热', fx: 'stumble' },
    clash: { title: '音爆冲击！', text: '⚡ {a} 贴脸超车掀翻音爆气浪，把 {t} 震得踉跄减速！', badge: '音爆震晕', fx: 'bolt' },
    reverse: { title: '过冲漂移！', text: '↩️ {a} 油门踩死刹不住车，一记华丽甩尾莫名其妙倒着冲了回去！', badge: '甩尾倒跑', fx: 'reverse' },
    swap: { title: '光速折跃！', text: '⚡ {a} 飙出虫洞残影，唰一声和 {t} 强行互换了身位！', badge: '光速换位', fx: 'swap' },
    vanish: { title: '冲出大气层！', text: '🚀 {a} 刹车彻底失灵油门焊死，一头冲破大气层彻底没影了！', badge: '冲上太空', icon: '🚀', fx: 'fly' },
    ko: { title: '尾焰送客！', text: '🔥 {a} 氮气尾焰火力全开，直接把 {t} 崩上云霄彻底蒸发了！', badge: '被崩飞了', icon: '🚀', fx: 'fly' },
    sweep: { title: '超光速清场！', text: '⚡ {a} 突破音障引发全场音爆，把 {t} 全震出赛场没影！独吞全场奖池！', badge: '音爆清场', icon: '⚡', fx: 'fly' },
    void: { title: '测速仪炸了！', text: '🚨 {a} 飙太快把终点测速仪和计时屏全烧炸了，本场作废，入场费原路退回！', badge: '测速炸了', icon: '⚡', fx: 'bolt' },
  },
  steady: {
    boost: { title: '稳健提速！', text: '🐢 {a} 心如止水调整呼吸，踩出教科书般的巡航节奏悄然反超！', badge: '稳健巡航', fx: 'boost' },
    stumble: { title: '原地打坐！', text: '🪨 {a} 突然决定修身养性，原地盘腿打坐思考了半秒狗生！', badge: '打坐参禅', fx: 'stumble' },
    clash: { title: '太极卸力！', text: '🌀 {a} 淡定使出一招四两拨千斤，把冲过来的 {t} 顺手带偏减速！', badge: '被太极带偏', fx: 'stumble' },
    reverse: { title: '回头散步！', text: '🐢 {a} 觉得刚路过的风景不错，淡定掉头回去溜达了一截！', badge: '佛系折返', fx: 'reverse' },
    swap: { title: '禅意移形！', text: '🌀 {a} 闭眼轻叹一口气，睁眼竟已和 {t} 神奇互换了位置！', badge: '禅意换位', fx: 'swap' },
    vanish: { title: '提前退休！', text: '💨 {a} 觉得输赢皆是浮云，慢悠悠走出赛场回家泡茶消失了！', badge: '提前退休', icon: '💨', fx: 'flee' },
    ko: { title: '度化退场！', text: '🌀 {a} 现场给 {t} 讲了半分钟人生哲理，直接把对方劝退离开赛场了！', badge: '被劝退了', icon: '💨', fx: 'flee' },
    sweep: { title: '佛光普照！', text: '🪨 {a} 开启终极摆烂结界，把 {t} 全劝回家躺平了！独吞全场奖池！', badge: '被劝回家', icon: '🪨', fx: 'flee' },
    void: { title: '全员摆烂！', text: '🚨 {a} 散发出超强佛系气场，全场选手一起原地躺平拒跑，入场费原路退回！', badge: '集体躺平', icon: '🪨', fx: 'stumble' },
  },
  trickster: {
    boost: { title: '整活开秀！', text: '🎭 {a} 突然踩上隐藏滑板摆出帅气姿势，丝滑飙出一大截！', badge: '滑板飙车', fx: 'boost' },
    stumble: { title: '耍帅翻车！', text: '🎭 {a} 边跑边朝镜头比耶耍帅，结果左脚绊右脚原地滚了两圈！', badge: '耍帅摔跤', fx: 'stumble' },
    clash: { title: '影帝碰瓷！', text: '🎭 {a} 冲上去戏精附体假摔碰瓷，把 {t} 唬得急刹减速！', badge: '被碰瓷了', fx: 'stumble' },
    reverse: { title: '太空漫步！', text: '🎭 {a} 戏瘾发作原地跳起太空步，丝滑倒退了一大截还不忘回头眨眼！', badge: '炫技倒走', fx: 'reverse' },
    swap: { title: '偷梁换柱！', text: '🎭 {a} 甩出一块魔术红布一抖，唰一声和 {t} 当场互换了位置！', badge: '魔术换位', fx: 'swap' },
    vanish: { title: '大变活狗！', text: '💨 {a} 现场表演逃脱魔术钻进帽子，结果真把自己变没找不着了！', badge: '魔术失踪', icon: '💨', fx: 'drop' },
    ko: { title: '幕后拉黑！', text: '🎭 {a} 偷偷拉响舞台陷阱机关，咔嚓一声把 {t} 掉进活板门没影了！', badge: '掉进陷阱', icon: '🕳️', fx: 'drop' },
    sweep: { title: '全场谢幕！', text: '🎭 {a} 一把拉下舞台总幕布，把 {t} 全打包送去后台！独吞全场奖池！', badge: '被送后台', icon: '💨', fx: 'drop' },
    void: { title: '抢走话筒！', text: '🚨 {a} 冲上解说台抢走裁判话筒宣布中场休息，本场作废，入场费原路退回！', badge: '戏精搅局', icon: '🚨', fx: 'stumble' },
  },
  glutton: {
    boost: { title: '闻香暴走！', text: '🍖 {a} 闻到终点传来的烤肉香气，狂流口水全速干饭冲刺！', badge: '闻香暴冲', fx: 'boost' },
    stumble: { title: '路边偷吃！', text: '🍖 {a} 眼尖瞄到草坪上有半根火腿肠，紧急刹停偷啃了一口！', badge: '偷吃零食', fx: 'stumble' },
    clash: { title: '强抢零食！', text: '🍖 {a} 顺爪把 {t} 藏在口袋的小饼干摸走了，气得对方急停跺脚！', badge: '零食被抢', fx: 'stumble' },
    reverse: { title: '回头捡串！', text: '🍢 {a} 想起刚才路过一根大肉串没吃干净，果断掉头跑回去补一口！', badge: '回头干饭', fx: 'reverse' },
    swap: { title: '拼桌换座！', text: '🍖 {a} 端着饭盆硬挤过去和 {t} 拼桌，两只挤着挤着互换了身位！', badge: '拼桌换位', fx: 'swap' },
    vanish: { title: '溜去吃席！', text: '🍢 {a} 嗅到体育场外的夜市烧烤摊，直接翻墙溜去吃席彻底消失了！', badge: '溜去吃串', icon: '🍖', fx: 'flee' },
    ko: { title: '美食诱拐！', text: '🍖 {a} 朝场外甩出豪华大肉骨头，直接把 {t} 诱拐出赛场没影了！', badge: '被肉拐跑', icon: '🍖', fx: 'flee' },
    sweep: { title: '干饭之王！', text: '🍖 {a} 胃口大开暴风吸入，一口气把 {t} 全打包送出场外！独吞全场奖池！', badge: '被打包了', icon: '💨', fx: 'eaten' },
    void: { title: '外卖到了！', text: '🚨 {a} 点的特大份烧烤外卖送到跑道中间，全员弃赛开吃，入场费原路退回！', badge: '集体干饭', icon: '🍖', fx: 'stumble' },
  },
  lucky: {
    boost: { title: '天降顺风！', text: '🍀 {a} 锦鲤附体踩中神秘顺风带，轻轻松松飘出一大截！', badge: '欧气加持', fx: 'boost' },
    stumble: { title: '低头捡钱！', text: '🍀 {a} 眼尖在红土里捡到一枚闪亮硬币，蹲下揣兜耽误了半秒！', badge: '顺路捡钱', fx: 'stumble' },
    clash: { title: '欧气反弹！', text: '🍀 {a} 随手踢飞一颗小石子，居然九曲回肠精准绊住了 {t}！', badge: '莫名躺枪', fx: 'stumble' },
    reverse: { title: '玄学走位！', text: '🍀 {a} 坚信退一步海阔天空，迷之自信倒跑了一截蓄力！', badge: '玄学走位', fx: 'reverse' },
    swap: { title: '锦鲤换运！', text: '🍀 {a} 周身金光一闪发动锦鲤换运，凭空和 {t} 互换了排名位置！', badge: '锦鲤换位', fx: 'swap' },
    vanish: { title: '误入秘境！', text: '✨ {a} 跑着跑着一脚踩进神秘彩虹传送门，直接穿越异世界失联了！', badge: '穿越异界', icon: '✨', fx: 'drop' },
    ko: { title: '天降好运箱！', text: '🍀 {a} 召唤天降巨型盲盒，哐当一声把 {t} 扣进盒里邮寄走了！', badge: '被打包邮走', icon: '🎁', fx: 'drop' },
    sweep: { title: '欧皇清场！', text: '🍀 {a} 抽中万中无一的「全员免战卡」，直接把 {t} 全送走领安慰奖！独吞全场奖池！', badge: '欧气碾压', icon: '✨', fx: 'fly' },
    void: { title: '裁判中大奖！', text: '🚨 {a} 送裁判的彩票居然中头奖了，裁判连夜辞职跑路，本场作废，入场费原路退回！', badge: '裁判跑路', icon: '🚨', fx: 'flee' },
  },
  boss: {
    boost: { title: '霸王冲锋！', text: '🔥 {a} 霸道气场全开怒吼一声，重装拆家模式全速碾压突进！', badge: '霸王狂飙', fx: 'boost' },
    stumble: { title: '怒咬护栏！', text: '🔥 {a} 嫌赛道护栏不顺眼，停下来狠狠啃了两口才继续跑！', badge: '顺嘴拆栏', fx: 'stumble' },
    clash: { title: '霸道撞飞！', text: '💥 {a} 横冲直撞一记铁肩撞击，把 {t} 撞得东倒西歪减速！', badge: '被撞歪了', fx: 'stumble' },
    reverse: { title: '撞墙反弹！', text: '💥 {a} 怒气冲太猛一头撞上赛道挡板，像炮弹一样倒弹回一大截！', badge: '怒撞反弹', fx: 'reverse' },
    swap: { title: '强行抢道！', text: '🔥 {a} 霸道一把拎起 {t} 甩到身后，两人直接强行互换了位置！', badge: '霸道换位', fx: 'swap' },
    vanish: { title: '拆墙越狱！', text: '🔥 {a} 嫌跑道太窄直接一头撞穿体育场外墙，扬长而去彻底没影了！', badge: '拆墙溜了', icon: '🔥', fx: 'flee' },
    ko: { title: '霸王踢馆！', text: '💥 {a} 脾气上头一脚暴踹，直接把 {t} 踢成流星飞出体育场没影了！', badge: '被踹上天', icon: '🔥', fx: 'fly' },
    sweep: { title: '拆家清场！', text: '🔥 {a} 彻底暴走把整条赛道掀了个底朝天，把 {t} 全震飞没影！独吞全场奖池！', badge: '被震飞了', icon: '🔥', fx: 'fly' },
    void: { title: '终点被拆了！', text: '🚨 {a} 冲过去三两下把终点门框拆成废铁，没法判名次，入场费原路退回！', badge: '拆了终点', icon: '🚨', fx: 'bolt' },
  },
};

db.exec(`
CREATE TABLE IF NOT EXISTS fun_pet (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  trait TEXT NOT NULL DEFAULT 'sprint',
  emoji TEXT NOT NULL DEFAULT '🐶',
  sprite TEXT NOT NULL DEFAULT 'dog_0',
  avatar TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fun_pet_user ON fun_pet(user_id, id);
`);

export type Pet = {
  id: number;
  userId: number;
  name: string;
  trait: PetTraitId;
  emoji: string;
  sprite: string;
  avatar: string;
  avatarUrl: string;
  createdAt: number;
  updatedAt: number;
};

export type PetInput = {
  name: unknown;
  trait?: unknown;
  sprite?: unknown;
  emoji?: unknown;
  avatarData?: unknown;
  avatarBytes?: Buffer;
  useDiscordAvatar?: boolean;
  discordAvatarHash?: string | null;
};

export type PetUpdateInput = Partial<PetInput> & {
  clearAvatar?: boolean;
};

const bad = (code: string, msg: string) => new HttpError(400, code, msg);

export function petAvatarDir(): string {
  return join(config.dataDir, 'pet-avatars');
}

export function petAvatarUrl(avatar: string): string {
  return avatar && PET_AVATAR_RE.test(avatar) ? `api/fun/pet-avatar/${avatar}` : '';
}

export function petAvatarFilePath(filename: string): string | null {
  if (!filename || !PET_AVATAR_RE.test(filename)) return null;
  const full = join(petAvatarDir(), filename);
  return existsSync(full) ? full : null;
}

function rowToPet(r: any): Pet {
  const trait: PetTraitId = isPetTrait(r.trait) ? r.trait : 'sprint';
  const sprite = PET_SPRITE_RE.test(String(r.sprite || '')) ? String(r.sprite) : 'dog_0';
  const avatar = PET_AVATAR_RE.test(String(r.avatar || '')) ? String(r.avatar) : '';
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    name: String(r.name || ''),
    trait,
    emoji: String(r.emoji || SPRITE_EMOJI[Number(sprite.slice(4))] || '🐶'),
    sprite,
    avatar,
    avatarUrl: petAvatarUrl(avatar),
    createdAt: Number(r.created_at || 0),
    updatedAt: Number(r.updated_at || 0),
  };
}

export function cleanPetName(raw: unknown): string {
  if (typeof raw !== 'string') throw bad('pet_bad_name', '请给宠物起个名字');
  const s = raw.replace(/[\r\n\t`<>]/g, '').replace(/\s+/g, ' ').trim();
  const chars = [...s];
  if (!chars.length) throw bad('pet_bad_name', '宠物名字不能为空');
  if (chars.length > PET_NAME_MAX) throw bad('pet_bad_name', `宠物名字最多 ${PET_NAME_MAX} 个字`);
  return s;
}

function resolveSpriteAndEmoji(spriteRaw: unknown, emojiRaw: unknown, fallbackSprite = 'dog_0'): { sprite: string; emoji: string } {
  let sprite = fallbackSprite;
  if (typeof spriteRaw === 'number' && Number.isInteger(spriteRaw) && spriteRaw >= 0 && spriteRaw < 10) {
    sprite = `dog_${spriteRaw}`;
  } else if (typeof spriteRaw === 'string' && PET_SPRITE_RE.test(spriteRaw.trim())) {
    sprite = spriteRaw.trim();
  } else if (typeof spriteRaw === 'string' && /^[0-9]$/.test(spriteRaw.trim())) {
    sprite = `dog_${spriteRaw.trim()}`;
  }
  const idx = Number(sprite.slice(4)) || 0;
  let emoji = SPRITE_EMOJI[idx] || '🐶';
  if (typeof emojiRaw === 'string') {
    const e = emojiRaw.trim();
    if (e && [...e].length <= 4 && !/[\r\n`<>]/.test(e)) emoji = e;
  }
  return { sprite, emoji };
}

function decodeBase64Image(data: unknown): Buffer {
  if (typeof data !== 'string' || !data.trim()) throw bad('pet_bad_image', '图片数据为空');
  let b64 = data.trim();
  const m = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i.exec(b64);
  if (m) b64 = m[1];
  // 粗略提前拦截超大载荷（base64 约膨胀 1.34 倍）
  if (b64.length > Math.ceil(PET_AVATAR_MAX_BYTES * 1.45)) {
    throw bad('pet_image_too_large', '图片不能超过 2.5MB');
  }
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length || buf.length > PET_AVATAR_MAX_BYTES) {
    throw bad('pet_image_too_large', '图片不能超过 2.5MB');
  }
  return buf;
}

/** 安全下载单张图片（限定字节上限与超时）。 */
async function downloadImageBytes(url: string, label: string): Promise<Buffer> {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw bad('pet_avatar_fetch', `${label}下载失败（HTTP ${r.status}）`);
  const cl = Number(r.headers.get('content-length') || 0);
  if (cl > PET_AVATAR_MAX_BYTES) throw bad('pet_image_too_large', '图片不能超过 2.5MB');
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > PET_AVATAR_MAX_BYTES) {
    throw bad('pet_image_too_large', '图片大小不合法（须在 2.5MB 以内）');
  }
  return buf;
}

/** 安全拉取 Discord 附件图片（严格限制 discord CDN 域名，防 SSRF）。 */
export async function fetchDiscordAttachmentBytes(rawUrl: string): Promise<Buffer> {
  let u: URL;
  try { u = new URL(rawUrl); } catch { throw bad('pet_bad_image', '图片链接不合法'); }
  if (u.protocol !== 'https:' || (u.hostname !== 'cdn.discordapp.com' && u.hostname !== 'media.discordapp.net')) {
    throw bad('pet_bad_image', '仅支持 Discord 官方图片附件');
  }
  return downloadImageBytes(u.toString(), '附件图片');
}

/** 拉取用户的 Discord 头像字节（支持传入交互中现成的 avatarHash，或由 Bot Token 实时查询）。 */
export async function fetchDiscordAvatarBytes(uid: number, avatarHash?: string | null): Promise<Buffer> {
  const row = one('SELECT discord_id FROM users WHERE id = ?', uid);
  const discordId = String(row?.discord_id || '');
  if (!/^\d{5,25}$/.test(discordId)) throw bad('pet_no_discord', '当前账号未绑定有效的 Discord 账号');
  let hash = avatarHash || '';
  if (!hash) {
    const tok = site.discord().botToken;
    if (tok) {
      const ur = await fetch(`https://discord.com/api/v10/users/${discordId}`, {
        headers: { Authorization: 'Bot ' + tok },
        signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      if (ur?.ok) {
        const j: any = await ur.json().catch(() => null);
        if (j?.avatar) hash = String(j.avatar);
      }
    }
  }
  const url = hash
    ? `https://cdn.discordapp.com/avatars/${discordId}/${encodeURIComponent(hash)}.png?size=256`
    : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(discordId) >> 22n) % 6n)}.png`;
  return downloadImageBytes(url, 'Discord 头像');
}

/** 将上传字节洗图重编码为 128×128 圆形徽章 PNG 并写入持久化目录。 */
async function saveProcessedAvatar(uid: number, rawBytes: Buffer): Promise<string> {
  if (!rawBytes.length || rawBytes.length > PET_AVATAR_MAX_BYTES) {
    throw bad('pet_image_too_large', '图片不能超过 2.5MB');
  }
  const dir = petAvatarDir();
  mkdirSync(dir, { recursive: true });
  const filename = `p_${uid}_${randomBytes(6).toString('hex')}.png`;
  const outPath = join(dir, filename);
  const res = await processPetAvatar(rawBytes, outPath);
  if (!res.ok) {
    try { if (existsSync(outPath)) unlinkSync(outPath); } catch { /* ignore */ }
    throw bad('pet_bad_image', '图片解析失败，请上传 PNG / JPG / WebP 格式图片');
  }
  return filename;
}

/** 安全删除不再被任何宠物或近期比赛引用的旧头像文件。 */
function tryDeleteOldAvatar(filename: string) {
  if (!filename || !PET_AVATAR_RE.test(filename)) return;
  const usedByPet = one('SELECT 1 FROM fun_pet WHERE avatar = ? LIMIT 1', filename);
  if (usedByPet) return;
  const recentCutoff = Date.now() - 24 * 3600e3;
  const usedByRecentSeat = one(
    'SELECT 1 FROM fun_seat s JOIN fun_race r ON r.id = s.race_id WHERE s.pet_avatar = ? AND (r.state = \'wait\' OR COALESCE(r.end_at, r.created_at) > ?) LIMIT 1',
    filename, recentCutoff,
  );
  if (usedByRecentSeat) return;
  const full = join(petAvatarDir(), filename);
  try { if (existsSync(full)) unlinkSync(full); } catch { /* ignore */ }
}

/** 定期清理超过 24 小时且无任何宠物或近期赛场引用的孤儿头像文件。 */
export function pruneOrphanPetAvatars(): number {
  const dir = petAvatarDir();
  if (!existsSync(dir)) return 0;
  let removed = 0;
  const cutoff = Date.now() - 24 * 3600e3;
  const keep = new Set<string>();
  for (const r of all("SELECT avatar FROM fun_pet WHERE avatar <> ''")) keep.add(String(r.avatar));
  for (const r of all(
    "SELECT DISTINCT s.pet_avatar FROM fun_seat s JOIN fun_race r ON r.id = s.race_id WHERE s.pet_avatar IS NOT NULL AND s.pet_avatar <> '' AND (r.state = 'wait' OR COALESCE(r.end_at, r.created_at) > ?)",
    cutoff,
  )) {
    keep.add(String(r.pet_avatar));
  }
  for (const f of readdirSync(dir)) {
    if (!PET_AVATAR_RE.test(f) || keep.has(f)) continue;
    const full = join(dir, f);
    try {
      if (statSync(full).mtimeMs < cutoff) {
        unlinkSync(full);
        removed++;
      }
    } catch { /* ignore */ }
  }
  return removed;
}

export function listPets(uid: number): Pet[] {
  return all('SELECT * FROM fun_pet WHERE user_id = ? ORDER BY id ASC', uid).map(rowToPet);
}

export function getPet(uid: number, petId: number): Pet | null {
  if (!Number.isInteger(petId) || petId <= 0) return null;
  const r = one('SELECT * FROM fun_pet WHERE id = ? AND user_id = ?', petId, uid);
  return r ? rowToPet(r) : null;
}

export async function createPet(uid: number, input: PetInput): Promise<Pet> {
  const cur = listPets(uid);
  if (cur.length >= PET_MAX) throw bad('pet_limit', `每人最多领养 ${PET_MAX} 只赛宠`);
  const name = cleanPetName(input.name);
  if (cur.some((p) => p.name === name)) throw bad('pet_dup_name', '你已经有叫这个名字的赛宠了');
  const trait: PetTraitId = input.trait == null ? 'sprint' : isPetTrait(input.trait) ? input.trait : (() => { throw bad('pet_bad_trait', '性格参数不对'); })();
  const { sprite, emoji } = resolveSpriteAndEmoji(input.sprite, input.emoji, `dog_${cur.length % 10}`);

  let avatar = '';
  if (input.avatarBytes) {
    avatar = await saveProcessedAvatar(uid, input.avatarBytes);
  } else if (input.avatarData) {
    avatar = await saveProcessedAvatar(uid, decodeBase64Image(input.avatarData));
  } else if (input.useDiscordAvatar) {
    const bytes = await fetchDiscordAvatarBytes(uid, input.discordAvatarHash);
    avatar = await saveProcessedAvatar(uid, bytes);
  }

  // 异步洗图完成后再次复核数量与重名，防止并发突破上限
  const again = listPets(uid);
  if (again.length >= PET_MAX) {
    tryDeleteOldAvatar(avatar);
    throw bad('pet_limit', `每人最多领养 ${PET_MAX} 只赛宠`);
  }
  if (again.some((p) => p.name === name)) {
    tryDeleteOldAvatar(avatar);
    throw bad('pet_dup_name', '你已经有叫这个名字的赛宠了');
  }

  const ts = Date.now();
  const id = Number(
    run(
      'INSERT INTO fun_pet(user_id, name, trait, emoji, sprite, avatar, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)',
      uid, name, trait, emoji, sprite, avatar, ts, ts,
    ).lastInsertRowid,
  );
  return getPet(uid, id)!;
}

export async function updatePet(uid: number, petId: number, input: PetUpdateInput): Promise<Pet> {
  const existing = getPet(uid, petId);
  if (!existing) throw new HttpError(404, 'pet_not_found', '找不到这只赛宠');

  const name = input.name !== undefined ? cleanPetName(input.name) : existing.name;
  const others = listPets(uid).filter((p) => p.id !== petId);
  if (others.some((p) => p.name === name)) throw bad('pet_dup_name', '你已经有叫这个名字的赛宠了');

  const trait: PetTraitId = input.trait !== undefined
    ? (isPetTrait(input.trait) ? input.trait : (() => { throw bad('pet_bad_trait', '性格参数不对'); })())
    : existing.trait;

  const { sprite, emoji } = (input.sprite !== undefined || input.emoji !== undefined)
    ? resolveSpriteAndEmoji(input.sprite ?? existing.sprite, input.emoji, existing.sprite)
    : { sprite: existing.sprite, emoji: existing.emoji };

  let avatar = existing.avatar;
  let newAvatar = '';
  if (input.clearAvatar) {
    avatar = '';
  } else if (input.avatarBytes) {
    newAvatar = await saveProcessedAvatar(uid, input.avatarBytes);
    avatar = newAvatar;
  } else if (input.avatarData) {
    newAvatar = await saveProcessedAvatar(uid, decodeBase64Image(input.avatarData));
    avatar = newAvatar;
  } else if (input.useDiscordAvatar) {
    const bytes = await fetchDiscordAvatarBytes(uid, input.discordAvatarHash);
    newAvatar = await saveProcessedAvatar(uid, bytes);
    avatar = newAvatar;
  }

  // 确认期间没有被删掉
  if (!getPet(uid, petId)) {
    if (newAvatar) tryDeleteOldAvatar(newAvatar);
    throw new HttpError(404, 'pet_not_found', '找不到这只赛宠');
  }

  run(
    'UPDATE fun_pet SET name=?, trait=?, emoji=?, sprite=?, avatar=?, updated_at=? WHERE id=? AND user_id=?',
    name, trait, emoji, sprite, avatar, Date.now(), petId, uid,
  );
  // 同步更新仍在等人的房间座位里的快照
  run(
    `UPDATE fun_seat SET pet_name=?, pet_trait=?, pet_emoji=?, pet_sprite=?, pet_avatar=?
     WHERE user_id=? AND pet_id=? AND race_id IN (SELECT id FROM fun_race WHERE state='wait')`,
    name, trait, emoji, sprite, avatar, uid, petId,
  );

  if (existing.avatar && existing.avatar !== avatar) tryDeleteOldAvatar(existing.avatar);
  return getPet(uid, petId)!;
}

export function deletePet(uid: number, petId: number): { deleted: number; touchedRaces: number[] } {
  const existing = getPet(uid, petId);
  if (!existing) throw new HttpError(404, 'pet_not_found', '找不到这只赛宠');

  const waitingRaces = all(
    "SELECT s.race_id FROM fun_seat s JOIN fun_race r ON r.id = s.race_id WHERE s.user_id = ? AND s.pet_id = ? AND r.state = 'wait'",
    uid, petId,
  ).map((r) => Number(r.race_id));

  // 如果正在候场房间里用着这只宠物，退回当前槽位对应的公共狗
  if (waitingRaces.length) {
    run(
      `UPDATE fun_seat SET pet_id=NULL, pet_name=NULL, pet_trait=NULL, pet_emoji=NULL, pet_sprite=NULL, pet_avatar=NULL
       WHERE user_id=? AND pet_id=? AND race_id IN (SELECT id FROM fun_race WHERE state='wait')`,
      uid, petId,
    );
  }
  run('DELETE FROM fun_pet WHERE id = ? AND user_id = ?', petId, uid);
  if (existing.avatar) tryDeleteOldAvatar(existing.avatar);
  return { deleted: petId, touchedRaces: waitingRaces };
}

/** 管理员一键重置违规自定义头像为默认预设形象。 */
export function adminResetPetAvatar(petId: number): Pet {
  const r = one('SELECT * FROM fun_pet WHERE id = ?', petId);
  if (!r) throw new HttpError(404, 'pet_not_found', '找不到这只赛宠');
  const prev = rowToPet(r);
  run("UPDATE fun_pet SET avatar = '', updated_at = ? WHERE id = ?", Date.now(), petId);
  run(
    `UPDATE fun_seat SET pet_avatar = '' WHERE pet_id = ? AND race_id IN (SELECT id FROM fun_race WHERE state = 'wait')`,
    petId,
  );
  if (prev.avatar) tryDeleteOldAvatar(prev.avatar);
  return rowToPet(one('SELECT * FROM fun_pet WHERE id = ?', petId)!);
}
