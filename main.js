/************************************************************************
 *  EXAMEN IA  –  main.js                                               *
 *  ▸ Descarga el banco de preguntas vía HTTP GET /preguntas (puerto 3000)
 *  ▸ Envío de resultados via POST /log (mismo proceso Node)            *
 ************************************************************************/

import { world, system, System } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import {
  http, HttpRequest, HttpRequestMethod, HttpHeader
} from "@minecraft/server-net";

/* ───────────── 1. Preguntas se descargan dinámicamente ───────────── */
let questions = [];                         // se llena al arrancar

async function cargarPreguntas() {
  const req = new HttpRequest("http://127.0.0.1:3000/preguntas");
  req.method = HttpRequestMethod.Get;
  try {
    const res = await http.request(req);
    if (res.status === 200) {
      questions = JSON.parse(res.body);
      world.sendMessage(`📚 Banco de preguntas cargado (${questions.length})`);
    } else {
      world.sendMessage(`❌ Error ${res.status} al obtener preguntas`);
    }
  } catch (e) {
    world.sendMessage("❌ No se pudo contactar al servidor de preguntas");
    console.warn(JSON.stringify(e));
  }
}

/* Se descarga una vez al crear el mundo */
world.afterEvents.worldInitialize.subscribe(cargarPreguntas);

/* ───────────── 2. Helper para POST de resultados ───────────── */
async function sendResultLine(line) {
  const req = new HttpRequest("http://127.0.0.1:3000/log");
  req.method = HttpRequestMethod.Post;
  req.headers = [new HttpHeader("Content-Type", "text/plain")];
  req.body = line + "\n";
  try {
    const res = await http.request(req);
    if (res.status !== 200) console.warn("HTTP status:", res.status);
  } catch (e) {
    console.warn("HTTP EXCEPTION:", JSON.stringify(e));
  }
}

/* ───────────── 3. Constantes y utilidades ───────────── */
const START_PROP = "examStart";
const CORRECT_PROP = "correctCount";
const ANSWERED_KEY = "QuestionsResolved";
const DETAIL_KEY = "AnswerDetail";
const QUEST_PROP = "assignedQuestion";
const LAST_ID_PROP = "lastUserId";
const DATES_PREFIX = "dates";
const DURATION_MS = 2 * 60 * 1000;

const answeredKey = id => `${ANSWERED_KEY}_${id}`;
const correctKey = id => `${CORRECT_PROP}_${id}`;
const detailKey = id => `${DETAIL_KEY}_${id}`;
const letter = i => "abcdefghijklmnopqrstuvwxyz"[i];

/* ───────────── 4. Registro ───────────── */
export function showRegistrationForm(player) {
  new ModalFormData()
    .title("Registro Examen IA")
    .textField("Apellido Paterno", "", "")
    .textField("Apellido Materno", "", "")
    .textField("Nombre(s)", "", "")
    .textField("Grupo", "", "")
    .show(player).then(r => {
      if (r.canceled) return;
      const [ap1, ap2, nombres, grupo] = r.formValues;
      let last = world.getDynamicProperty(LAST_ID_PROP);
      last = typeof last === "number" ? last + 1 : 1;
      world.setDynamicProperty(LAST_ID_PROP, last);
      player.setDynamicProperty("id", last);
      world.setDynamicProperty(`${DATES_PREFIX}${last}`,
        JSON.stringify({ apellido1: ap1, apellido2: ap2, nombres, grupo }));
      player.nameTag = `${nombres} ${ap1}`;
    });
}

/* ───────────── 5. Formulario de pregunta ───────────── */
function showQuestionForm(player, npc) {
  if (questions.length === 0) {
    player.sendMessage("❌ Aún no se han cargado las preguntas.");
    return;
  }

  const idx = npc.getDynamicProperty(QUEST_PROP);
  const id = player.getDynamicProperty("id");
  if (typeof idx !== "number" || typeof id !== "number") return;
  if (idx >= questions.length) { player.sendMessage("❌ Índice de pregunta inválido."); return; }

  const ans = JSON.parse(world.getDynamicProperty(answeredKey(id)) || "[]");
  if (ans.includes(idx)) { player.sendMessage("⚠️ Ya contestaste."); return; }

  const q = questions[idx];
  const f = new ActionFormData().title(`Pregunta ${idx + 1}`).body(q.text);
  q.options.forEach(o => f.button(o));

  f.show(player).then(res => {
    if (res.canceled) return;

    if (res.selection === q.correct) {
      player.sendMessage("§a✅ Correcto");
      world.setDynamicProperty(correctKey(id),
        (world.getDynamicProperty(correctKey(id)) || 0) + 1);
    } else {
      player.sendMessage("§c❌ Incorrecto");
    }

    ans.push(idx);
    world.setDynamicProperty(answeredKey(id), JSON.stringify(ans));

    const det = JSON.parse(world.getDynamicProperty(detailKey(id)) || "{}");
    det[idx + 1] = letter(res.selection);
    world.setDynamicProperty(detailKey(id), JSON.stringify(det));

    if (ans.length === questions.length) showResult(player);
  });
}

/* ───────────── 6. Resultado ───────────── */
export function showResult(player) {
  const id = player.getDynamicProperty("id");
  if (typeof id !== "number") return;

  const datos = JSON.parse(world.getDynamicProperty(`${DATES_PREFIX}${id}`) || "{}");
  const correct = world.getDynamicProperty(correctKey(id)) || 0;
  const det = JSON.parse(world.getDynamicProperty(detailKey(id)) || "{}");
  const ansStr = Object.entries(det).map(([k, v]) => `${k}:${v}`).join(",");

  const line = [
    id,
    `${datos.apellido1 ?? ""} ${datos.apellido2 ?? ""} ${datos.nombres ?? ""}`,
    datos.grupo ?? "",
    correct,
    (questions.length - correct),
    questions.length,
    ansStr,
    questions.length
  ].join(";");

  sendResultLine(line);

  new ActionFormData()
    .title("🏆 Resultado")
    .body(
      `Nombre: ${datos.nombres} ${datos.apellido1} ${datos.apellido2}\n` +
      `Grupo: ${datos.grupo}\n\nAciertos: ${correct} de ${questions.length}`
    ).button("Aceptar").show(player);
}

/* ───────────── 7. Eventos de interacción ───────────── */
world.beforeEvents.playerInteractWithEntity.subscribe(e => {
  if (e.target.getDynamicProperty(QUEST_PROP) !== undefined) {
    e.cancel = true; system.run(() => showQuestionForm(e.player, e.target));
  }
});
world.afterEvents.entityHitEntity.subscribe(e => {
  if (e.hitEntity.getDynamicProperty(QUEST_PROP) !== undefined) {
    system.run(() => showQuestionForm(e.damagingEntity, e.hitEntity));
  }
});

/* ───────────── 8. Triggers de scriptEvent ───────────── */
system.afterEvents.scriptEventReceive.subscribe(ev => {
  if (ev.id === "cobat:aaa")
    system.runTimeout(() => showRegistrationForm(ev.initiator), 20);



  if (ev.id === "cobat:iniciar") {
    if (questions.length === 0) {
      ev.initiator.sendMessage("❌ Preguntas no cargadas; no se puede iniciar.");
      return;
    }
    world.sendMessage("⏱ Examen iniciado (15 min)");
    world.getAllPlayers().forEach(p => {
      const pid = p.getDynamicProperty("id");
      p.setDynamicProperty(START_PROP, Date.now());
      world.setDynamicProperty(correctKey(pid), 0);
      world.setDynamicProperty(answeredKey(pid), "[]");
      world.setDynamicProperty(detailKey(pid), "{}");
    });
  }
});

/* ───────────── 9. Temporizador ActionBar ───────────── */
system.runInterval(() => {
  const now = Date.now();
  for (const p of world.getAllPlayers()) {
    const start = p.getDynamicProperty(START_PROP);
    if (!start) continue;
    const left = DURATION_MS - (now - start);
    if (left <= 0) { showResult(p); p.setDynamicProperty(START_PROP, 0); continue; }
    const id = p.getDynamicProperty("id");
    const ans = JSON.parse(world.getDynamicProperty(answeredKey(id)) || "[]");
    const mm = Math.floor(left / 60000);
    const ss = Math.ceil((left % 60000) / 1000).toString().padStart(2, "0");
    p.onScreenDisplay.setActionBar(`⏱ ${mm}:${ss} | ${ans.length}/${questions.length}`);
  }
}, 20);
