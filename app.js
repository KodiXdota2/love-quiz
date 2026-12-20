// Игра для пары: сначала угадываешь ответы партнёра, потом отвечаешь про себя.
// Игроки соединяются напрямую (WebRTC через PeerJS), вопросы выбирает создатель комнаты.
const COMMON_COUNT = 7;
const SPECIAL_COUNT = 3;
const PREFIX = "quiz-pair-ru-";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PRONOUNS = {
  guy: { "он": "он", "него": "него", "ему": "ему", "его": "его" },
  girl: { "он": "она", "него": "неё", "ему": "ей", "его": "её" },
};

const $ = (id) => document.getElementById(id);
let peer, conn, isHost = false;
let me, foe, round, steps, current;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Подставляет род и делает первую букву заглавной.
function fill(text, role) {
  const s = text.replace(/\{(.+?)\}/g, (_, word) => PRONOUNS[role][word]);
  return s[0].toUpperCase() + s.slice(1);
}

// По 10 вопросов про каждого; общие вопросы у парня и девушки не повторяются.
function makeRound() {
  const common = shuffle(COMMON);
  const pick = (role, shared, special) =>
    shuffle([...shared, ...shuffle(special).slice(0, SPECIAL_COUNT)]).map(([self, guess, ...options]) => ({
      self: fill(self, role),
      guess: fill(guess, role),
      options,
    }));
  return {
    guy: pick("guy", common.slice(0, COMMON_COUNT), ABOUT_HIM),
    girl: pick("girl", common.slice(COMMON_COUNT, COMMON_COUNT * 2), ABOUT_HER),
  };
}

function show(id) {
  for (const s of ["lobby", "wait", "game"]) $(s).hidden = s !== id;
}

function status(text) { $("status").textContent = text; }

function myName(fallback) {
  const name = $("name").value.trim();
  localStorage.setItem("quizName", name);
  return name || fallback;
}

const roleName = (role) => (role === "guy" ? "Парень" : "Девушка");
const otherRole = (role) => (role === "guy" ? "girl" : "guy");

function reset(message) {
  const old = peer;
  peer = conn = round = null;
  if (old) old.destroy();
  $("create").disabled = $("join").disabled = false;
  show("lobby");
  status(message);
}

function start(hostMode, code) {
  if (typeof Peer === "undefined") return status("Не загрузилась библиотека связи. Обнови страницу.");
  isHost = hostMode;
  $("create").disabled = $("join").disabled = true;
  status("Подключение…");
  const p = hostMode ? new Peer(PREFIX + code) : new Peer();
  peer = p;

  p.on("open", () => {
    if (hostMode) {
      $("roomCode").textContent = code;
      $("link").value = location.origin + location.pathname + "?room=" + code;
      show("wait");
      status("");
      return;
    }
    const c = p.connect(PREFIX + code, { reliable: true });
    attach(c);
    setTimeout(() => {
      if (peer === p && !c.open) reset("Не удалось соединиться. Попробуй ещё раз или смени сеть.");
    }, 15000);
  });

  p.on("connection", (c) => {
    // В комнате только двое: лишнему отвечаем отказом.
    if (!hostMode || conn) {
      c.on("open", () => { c.send({ type: "full" }); setTimeout(() => c.close(), 500); });
      return;
    }
    attach(c);
  });

  p.on("error", (err) => {
    if (peer !== p) return;
    if (conn && conn.open) return; // игра уже идёт по прямому каналу
    if (err.type === "peer-unavailable") reset("Комната с таким кодом не найдена.");
    else if (err.type === "unavailable-id") reset("Этот код занят, создай игру ещё раз.");
    else reset("Ошибка соединения: " + err.type);
  });
}

function attach(c) {
  conn = c;
  c.on("open", () => { if (!isHost) c.send({ type: "hello", name: $("name").value.trim() }); });
  c.on("data", (msg) => { if (conn === c) receive(msg); });
  c.on("close", () => { if (conn === c) reset("Второй игрок вышел из игры."); });
}

function receive(msg) {
  if (msg.type === "full") {
    reset("В этой комнате уже играют двое.");
  } else if (msg.type === "hello" && isHost && !round) {
    const role = document.querySelector('input[name="role"]:checked').value;
    const guestName = String(msg.name).slice(0, 20) || roleName(otherRole(role));
    newRound({ name: myName(roleName(role)), role }, { name: guestName, role: otherRole(role) });
  } else if (msg.type === "round" && !isHost) {
    myName("");
    begin(msg.questions, msg.guest, msg.host);
  } else if (msg.type === "progress" && foe) {
    foe.done = msg.done;
    foe.answers = msg.answers; // приходят только после последнего вопроса
    render();
  }
}

function newRound(host, guest) {
  const questions = makeRound();
  conn.send({ type: "round", questions, host, guest });
  begin(questions, host, guest);
}

function begin(questions, mine, partner) {
  round = questions;
  current = 0;
  me = { name: mine.name, role: mine.role, done: 0, answers: null };
  foe = { name: partner.name, role: partner.role, done: 0, answers: null };
  steps = [
    ...round[foe.role].map((q) => ({ kind: "guess", title: q.guess, options: q.options })),
    ...round[me.role].map((q) => ({ kind: "self", title: q.self, options: q.options })),
  ];
  me.picks = [];
  show("game");
  status("");
  $("quiz").hidden = false;
  $("result").hidden = true;
  ask();
  render();
}

function ask() {
  const step = steps[current];
  const half = steps.length / 2;
  $("num").textContent = `Вопрос ${(current % half) + 1} из ${half}`;
  $("topic").textContent = step.kind === "guess"
    ? `Часть 1: угадай, что ответит ${foe.name}`
    : "Часть 2: теперь честно про себя";
  $("question").textContent = step.title;
  $("answers").replaceChildren(...step.options.map((text, i) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.onclick = () => answer(i);
    return b;
  }));
}

function answer(i) {
  const buttons = [...$("answers").children];
  buttons.forEach((b) => (b.disabled = true));
  buttons[i].classList.add("picked");
  me.picks.push(i);
  me.done++;
  if (me.done === steps.length) {
    const half = steps.length / 2;
    me.answers = { guess: me.picks.slice(0, half), self: me.picks.slice(half) };
  }
  conn.send({ type: "progress", done: me.done, answers: me.answers });
  render();

  const activeSteps = steps;
  setTimeout(() => {
    if (steps !== activeSteps || !conn) return;
    current++;
    if (current < steps.length) ask();
    else { $("quiz").hidden = true; render(); }
  }, 500);
}

// Сколько ответов партнёра угадал игрок.
const matches = (guesser, target) => guesser.answers.guess.filter((v, i) => v === target.answers.self[i]).length;

function render() {
  const over = Boolean(me.answers && foe.answers);
  for (const [key, p, other] of [["me", me, foe], ["foe", foe, me]]) {
    $(key + "Name").textContent = key === "me" ? p.name + " (ты)" : p.name;
    $(key + "Score").textContent = over ? matches(p, other) : "?";
    $(key + "Prog").textContent = over ? `угадано из ${steps.length / 2}` : `ответов: ${p.done} из ${steps.length}`;
  }
  if (!$("quiz").hidden) return;

  $("result").hidden = false;
  $("again").hidden = !(over && isHost);
  $("review").hidden = !over;
  if (!over) {
    $("verdict").textContent = `Ждём, пока ${foe.name} закончит…`;
    return;
  }
  const mine = matches(me, foe);
  const theirs = matches(foe, me);
  $("verdict").textContent = mine > theirs ? "Ты знаешь партнёра лучше! 🏆"
    : mine < theirs ? `${foe.name} знает тебя лучше! 🏆`
    : "Ничья: вы знаете друг друга одинаково ❤️";
  status(isHost ? "" : "Новый раунд запускает создатель комнаты.");
  $("review").replaceChildren(reviewBlock(me, foe, `Ты угадываешь: ${foe.name}`, "guess"), reviewBlock(foe, me, `${foe.name} угадывает тебя`, "self"));
}

function reviewBlock(guesser, target, heading, field) {
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const block = el("div", "");
  block.append(el("h3", heading));
  round[target.role].forEach((q, i) => {
    const truth = target.answers.self[i];
    const guess = guesser.answers.guess[i];
    const ok = truth === guess;
    const card = el("div", "", ok ? "card right" : "card wrong");
    card.append(
      el("b", q[field]),
      el("span", `Правда: ${q.options[truth]}`),
      el("span", ok ? "✅ Угадано" : `❌ Догадка: ${q.options[guess]}`)
    );
    block.append(card);
  });
  return block;
}

$("create").onclick = () => {
  const code = Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
  start(true, code);
};

$("join").onclick = () => {
  const code = $("code").value.trim().toUpperCase();
  if (code.length !== 5) return status("Введи код из 5 символов.");
  start(false, code);
};

$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("link").value);
    status("Ссылка скопирована.");
  } catch {
    $("link").select();
    status("Выдели и скопируй ссылку вручную.");
  }
};

$("again").onclick = () => newRound({ name: me.name, role: me.role }, { name: foe.name, role: foe.role });

$("name").value = localStorage.getItem("quizName") || "";
$("code").value = (new URLSearchParams(location.search).get("room") || "").slice(0, 5).toUpperCase();
if ($("code").value) {
  // Пришли по ссылке: роль уже выбрана создателем, остаётся войти.
  $("host").hidden = true;
  status("Впиши имя и нажми «Войти».");
}
