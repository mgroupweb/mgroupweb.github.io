import '../engine/audio.js'; // keeps evaluation order
import { params } from './config.js';
import { V3 } from './math.js';


/* ================= WORLD STATE ================= */
let L = null; // current level runtime
let levelGroup = null;
const solids = [];

/* ================= PLAYER & INPUT ================= */
const P = { punchP: 0, punchY: 0, sprayN: 0, lastShotT: -9, pos: new V3(), wallK: 0, vy: 0, onGround: true, land: 0, yaw: 0, pitch: 0, hp: 100, crouch: false, eye: 1.62, alive: true, bob: 0, speed: 0, w: 0, ammo: [30, 12], reserve: [90, Infinity], nextFire: 0, reloading: 0, switching: 0, bloom: 0, kick: 0, triggerHeld: false, triggerUsed: false, shake: 0 };
const input = { f: 0, b: 0, l: 0, r: 0, fire: false, use: false, walk: false, jx: 0, jy: 0, auto: null };
const keys = {};
const ADM = { n: 0, t: 0 }; // easter egg: "+" seven times in a row opens a small admin panel with the fly mode
const flyAllowed = () => true; // the owner wants the admin options everywhere, people in the room or not
const ADM_OPT = [['fly', 'admFly', 'Режим польоту'], ['god', 'admGod', 'Безсмертя'], ['inf', 'admAmmo', 'Нескінченні патрони']];

/* ================= SCREENS ================= */
let state = 'loading';

/* ================= ONLINE TEAM MODE =================
   Server: worker/strike-worker.js (Cloudflare Durable Object per room). Clients own their movement;
   the room owns HP, kills, score, respawns and the match clock. Teams: q = QA (SWAT model), n = MGROUP Terrorist (Soldier model). */
const NET_URL = (/^wss?:\/\//.test(params.get('server') || '') ? params.get('server') : 'wss://mgroup-strike.stupak-ol.workers.dev').replace(/\/$/, '');
const TEAM_NAME = { q: 'MGROUP SWAT', n: 'MGROUP Terrorist' };
const CLIENT_VER = '20261222i'; // bump on every release: players with another build get a refresh hint
const isFfa = () => N.mode === 'ffa';
const foe = (rp) => isFfa() || rp.team !== N.team;
const N = { ws: null, id: 0, team: 'q', mode: 'team', wantMode: 'team', map: 'office', wantMap: 'office', host: 0, bots: 0, wantBots: 0, verWarned: false, room: '', name: '', want: 'auto', players: new Map(), score: { q: 0, n: 0 }, goal: 30, endsAt: 0, skew: 0, phase: 'play', sendT: 0, pingT: 0, ping: 0, closing: false, full: false, quick: 0, k: 0, d: 0, losT: 0, round: null, money: 0, armor: 0, helmet: false, kit: false, bomb: null, bombG: null, siteG: null, siteAtk: '', act: '', actP: 0 };
const mpOn = () => !!(L && L.def.mode === 'mp');
/* ---------- «Підрив»: rounds, money, buy menu, bomb (the room owns the rules, see worker/strike-worker.js) ---------- */
const bombOn = () => mpOn() && N.mode === 'bomb' && !!N.round && N.round.phase !== 'warm';

/* ================= LOOP ================= */
let last = performance.now(), fpsAvg = 60;
export function setL(v) { return (L = v); }
export function setLevelGroup(v) { return (levelGroup = v); }
export function setState_(v) { return (state = v); }
export function setLast(v) { return (last = v); }
export function setFpsAvg(v) { return (fpsAvg = v); }
export { ADM, ADM_OPT, CLIENT_VER, L, N, NET_URL, P, TEAM_NAME, bombOn, flyAllowed, foe, fpsAvg, input, isFfa, keys, last, levelGroup, mpOn, solids, state };
