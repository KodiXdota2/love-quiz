// Два игрока соединяются напрямую (WebRTC через PeerJS). Создатель комнаты выбирает вопросы.
const COUNT = 10;
const PREFIX = "quiz-duel-ru-";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const $ = (id) => document.getElementById(id);
let peer, conn, isHost = false;
let me, foe, round, current;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeRound() {
  return shuffle(QUESTIONS).slice(0, COUNT).map(([topic, text, right, ...wrong]) => {
    const options = shuffle([right, ...wrong]);
    return { topic, text, options, correct: options.indexOf(right) };
  });
}

function show(id) {
  for (const s of ["lobby", "wait", "game"]) $(s).hidden = s !== id;
}

function status(text) { $("status").textContent = text; }

function myName() {
  const name = $("name").value.trim() || (isHost ? "Игрок 1" : "Игрок 2");
  localStorage.setItem("quizName", $("name").value.trim());
  return name;
}

function reset(message) {
  const old = peer;
  peer = conn = null;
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
  c.on("open", () => { if (!isHost) c.send({ type: "hello", name: myName() }); });
  c.on("data", (msg) => { if (conn === c) receive(msg); });
  c.on("close", () => { if (conn === c) reset("Второй игрок вышел из игры."); });
}

function receive(msg) {
  if (msg.type === "full") {
    reset("В этой комнате уже играют двое.");
  } else if (msg.type === "hello" && isHost && !round) {
    newRound(myName(), String(msg.name).slice(0, 20));
  } else if (msg.type === "round" && !isHost) {
    begin(msg.questions, msg.guest, msg.host);
  } else if (msg.type === "progress" && foe) {
    foe.score = msg.score;
    foe.done = msg.done;
    foe.marks = msg.marks;
    render();
  }
}

function newRound(hostName, guestName) {
  const questions = makeRound();
  conn.send({ type: "round", questions, host: hostName, guest: guestName });
  begin(questions, hostName, guestName);
}

function begin(questions, myNick, foeNick) {
  round = questions;
  current = 0;
  me = { name: myNick, score: 0, done: 0, marks: [] };
  foe = { name: foeNick, score: 0, done: 0, marks: [] };
  show("game");
  status("");
  $("quiz").hidden = false;
  $("result").hidden = true;
  ask();
  render();
}

function ask() {
  const q = round[current];
  $("num").textContent = `Вопрос ${current + 1} из ${round.length}`;
  $("topic").textContent = q.topic;
  $("question").textContent = q.text;
  $("answers").replaceChildren(...q.options.map((text, i) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.onclick = () => answer(i);
    return b;
  }));
}

function answer(i) {
  const q = round[current];
  const buttons = [...$("answers").children];
  buttons.forEach((b) => (b.disabled = true));
  buttons[q.correct].classList.add("right");
  if (i === q.correct) me.score++;
  else buttons[i].classList.add("wrong");
  me.done++;
  me.marks.push(i === q.correct);
  conn.send({ type: "progress", score: me.score, done: me.done, marks: me.marks });
  render();

  const activeRound = round;
  setTimeout(() => {
    if (round !== activeRound || !conn) return;
    current++;
    if (current < round.length) ask();
    else { $("quiz").hidden = true; render(); }
  }, 1100);
}

function render() {
  for (const [key, p] of [["me", me], ["foe", foe]]) {
    $(key + "Name").textContent = key === "me" ? p.name + " (ты)" : p.name;
    $(key + "Score").textContent = p.score;
    $(key + "Prog").textContent = `ответов: ${p.done} из ${round.length}`;
  }
  if (!$("quiz").hidden) return;

  const over = me.done === round.length && foe.done === round.length;
  $("result").hidden = false;
  $("again").hidden = !(over && isHost);
  $("verdict").textContent = !over ? "Ждём второго игрока…"
    : me.score > foe.score ? "Ты победил! 🏆"
    : me.score < foe.score ? `Победил ${foe.name}`
    : "Ничья!";
  status(over && !isHost ? "Новый раунд запускает создатель комнаты." : "");
  $("review").hidden = !over;
  if (over) renderReview();
}

// Разбор после финиша обоих: кто на какой вопрос как ответил.
function renderReview() {
  const cell = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const row = (tag, values) => {
    const tr = document.createElement("tr");
    tr.append(...values.map((v) => cell(tag, v)));
    return tr;
  };
  const mark = (ok) => (ok ? "✅" : "❌");
  $("review").replaceChildren(
    row("th", ["Вопрос", me.name, foe.name]),
    ...round.map((q, i) =>
      row("td", [`${q.text} — ${q.options[q.correct]}`, mark(me.marks[i]), mark(foe.marks[i])])
    )
  );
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

$("again").onclick = () => newRound(me.name, foe.name);

$("name").value = localStorage.getItem("quizName") || "";
$("code").value = (new URLSearchParams(location.search).get("room") || "").slice(0, 5).toUpperCase();
if ($("code").value) status("Впиши имя и нажми «Войти».");
