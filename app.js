"use strict";

const DATA = window.CONGESTION_DATA;
const LINES = DATA.lines; // 노선 이름 → { color, short }

// 1~8호선 "train": 열차 혼잡도, 30분 단위, 요일 유형·방향별
const SLOT_START = 5 * 60 + 30; // 첫 슬롯 05:30 (분)
const SLOT_COUNT = DATA.slots.length; // 05:30 ~ 다음 날 00:30, 39개
const TRAIN_BARS = 5; // 지금 + 이후 2시간(30분 × 4)
const TRAIN_BAR_MAX = 150; // 막대 높이 100%에 해당하는 혼잡도

// 그 밖의 노선 "station": 역 붐빔 지수(그 역의 최고 시간대 = 100), 1시간 단위, 요일·방향 구분 없음
const HOURS = DATA.hours; // [5, 6, ..., 23, 0]
const STATION_BARS = 3; // 지금 + 이후 2시간(1시간 × 2)

const DAY_NAMES = { weekday: "평일", saturday: "토요일", sunday: "일요일·공휴일" };

// 공휴일은 일요일 값을 쓴다. (대체공휴일 포함, 해마다 추가 필요)
const HOLIDAYS = new Set([
  "2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-03-01", "2026-03-02",
  "2026-05-05", "2026-05-24", "2026-05-25", "2026-06-03", "2026-06-06", "2026-08-15",
  "2026-08-17", "2026-09-24", "2026-09-25", "2026-09-26", "2026-10-03", "2026-10-05",
  "2026-10-09", "2026-12-25",
  "2027-01-01", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09", "2027-03-01",
  "2027-05-05", "2027-05-13", "2027-06-06", "2027-08-15", "2027-08-16", "2027-09-14",
  "2027-09-15", "2027-09-16", "2027-10-03", "2027-10-04", "2027-10-09", "2027-10-11",
  "2027-12-25", "2027-12-27",
]);

const $ = (id) => document.getElementById(id);
const el = {
  input: $("station-input"),
  suggestions: $("suggestions"),
  searchMessage: $("search-message"),
  result: $("result"),
  stationName: $("station-name"),
  lineChoices: $("line-choices"),
  directionChoices: $("direction-choices"),
  timeLabel: $("time-label"),
  timeToggle: $("time-toggle"),
  timeForm: $("time-form"),
  daySelect: $("day-select"),
  timeInput: $("time-input"),
  timeReset: $("time-reset"),
  lineNotice: $("line-notice"),
  serviceNotice: $("service-notice"),
  nowCard: $("now-card"),
  nowSlot: $("now-slot"),
  nowValue: $("now-value"),
  nowLevel: $("now-level"),
  nowMessage: $("now-message"),
  nowExtra: $("now-extra"),
  forecastTitle: $("forecast-title"),
  bars: $("forecast-bars"),
  forecastNote: $("forecast-note"),
  legend: $("legend"),
};

const state = {
  station: null,
  lineIndex: 0,
  directionIndex: 0,
  override: null, // { dayType, minutes } — "시간 바꾸기"로 고른 값
};

/* ---------- 시간 계산 ---------- */

function dateKey(date) {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

function dayTypeOf(date) {
  if (HOLIDAYS.has(dateKey(date)) || date.getDay() === 0) return "sunday";
  if (date.getDay() === 6) return "saturday";
  return "weekday";
}

// 자정~01시는 전날 운행의 연장(00:00, 00:30 슬롯)으로 본다.
function serviceMinutes(minutes) {
  return minutes < 60 ? minutes + 24 * 60 : minutes;
}

function currentMoment() {
  if (state.override) return state.override;
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const serviceDay = new Date(now);
  if (minutes < 60) serviceDay.setDate(serviceDay.getDate() - 1);
  return { dayType: dayTypeOf(serviceDay), minutes };
}

// 시각이 속한 30분 슬롯 번호. 운행 시간이 아니면 -1.
function slotIndexOf(minutes) {
  const index = Math.floor((serviceMinutes(minutes) - SLOT_START) / 30);
  return index >= 0 && index < SLOT_COUNT ? index : -1;
}

// 시각이 속한 1시간 칸 번호. 운행 시간이 아니면(01~04시) -1.
function hourIndexOf(minutes) {
  return HOURS.indexOf(Math.floor(minutes / 60) % 24);
}

function formatClock(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const period = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${period} ${h12}:${String(m).padStart(2, "0")}`;
}

function formatHour(hour) {
  const period = hour < 12 ? "오전" : "오후";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${period} ${h12}시`;
}

function slotRange(index) {
  return `${DATA.slots[index]}~${DATA.slots[index + 1] || "01:00"}`;
}

function hourRange(index) {
  const h = HOURS[index];
  return `${String(h).padStart(2, "0")}시~${String((h + 1) % 24).padStart(2, "0")}시`;
}

/* ---------- 단계 ---------- */

function levelOf(value, levels) {
  let level = levels[0];
  for (const candidate of levels) if (value >= candidate.min) level = candidate;
  return level;
}

function renderLegend(levels, unit) {
  el.legend.innerHTML = "";
  levels.forEach((level, i) => {
    const next = levels[i + 1];
    const range = next ? `${level.min}~${next.min}${unit}` : `${level.min}${unit} 이상`;
    const li = document.createElement("li");
    li.innerHTML = `<span class="swatch" style="background:${level.color}"></span>${level.name} ${range}`;
    el.legend.append(li);
  });
}

/* ---------- 검색 ---------- */

const CHOSEONG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

function toChoseong(text) {
  return [...text].map((ch) => {
    const code = ch.charCodeAt(0) - 0xac00;
    return code >= 0 && code <= 11171 ? CHOSEONG[Math.floor(code / 588)] : ch;
  }).join("");
}

const searchIndex = DATA.stations.map((station) => ({
  station,
  name: station.name,
  choseong: toChoseong(station.name),
}));

function normalize(text) {
  return text.replace(/\s+/g, "").trim();
}

function findStations(query) {
  const q = normalize(query);
  if (!q) return [];
  const withoutSuffix = q.length > 1 ? q.replace(/역$/, "") : q;
  const isChoseong = /^[ㄱ-ㅎ]+$/.test(q);

  const scored = [];
  for (const item of searchIndex) {
    let score = -1;
    if (item.name === q || item.name === withoutSuffix) score = 0;
    else if (item.name.startsWith(withoutSuffix)) score = 1;
    else if (item.name.includes(withoutSuffix)) score = 2;
    else if (isChoseong && item.choseong.startsWith(q)) score = 3;
    else if (isChoseong && item.choseong.includes(q)) score = 4;
    if (score >= 0) scored.push({ item, score });
  }
  scored.sort((a, b) => a.score - b.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name, "ko"));
  return scored.slice(0, 8).map((s) => s.item.station);
}

let suggestionList = [];
let activeSuggestion = -1;

function lineBadge(line) {
  const span = document.createElement("span");
  span.className = "line-badge";
  span.style.background = LINES[line]?.color || "#888";
  span.textContent = LINES[line]?.short || line;
  span.setAttribute("aria-label", line);
  return span;
}

function showSuggestions() {
  const query = el.input.value;
  suggestionList = findStations(query);
  activeSuggestion = suggestionList.length ? 0 : -1;
  el.suggestions.innerHTML = "";

  if (!normalize(query)) {
    hideSuggestions();
    el.searchMessage.textContent = "";
    return;
  }
  if (!suggestionList.length) {
    hideSuggestions();
    el.searchMessage.textContent = "찾는 역이 없어요. 신분당선 등 일부 노선은 자료가 없어 검색할 수 없어요.";
    return;
  }

  el.searchMessage.textContent = "";
  suggestionList.forEach((station, i) => {
    const li = document.createElement("li");
    li.id = `suggestion-${i}`;
    li.setAttribute("role", "option");
    const name = document.createElement("span");
    name.textContent = station.name;
    const lines = document.createElement("span");
    lines.className = "suggestion-lines";
    station.lines.forEach((l) => lines.append(lineBadge(l.line)));
    li.append(name, lines);
    li.addEventListener("mousedown", (event) => {
      event.preventDefault(); // 입력창 blur보다 먼저 선택되게
      selectStation(station);
    });
    el.suggestions.append(li);
  });
  el.suggestions.hidden = false;
  el.input.setAttribute("aria-expanded", "true");
  highlightSuggestion();
}

function hideSuggestions() {
  el.suggestions.hidden = true;
  el.input.setAttribute("aria-expanded", "false");
  el.input.removeAttribute("aria-activedescendant");
}

function highlightSuggestion() {
  [...el.suggestions.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === activeSuggestion)));
  if (activeSuggestion >= 0) el.input.setAttribute("aria-activedescendant", `suggestion-${activeSuggestion}`);
}

function onSearchKeydown(event) {
  if (el.suggestions.hidden && event.key !== "Enter") return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    activeSuggestion = (activeSuggestion + step + suggestionList.length) % suggestionList.length;
    highlightSuggestion();
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (!suggestionList.length) showSuggestions();
    if (suggestionList.length) selectStation(suggestionList[Math.max(activeSuggestion, 0)]);
  } else if (event.key === "Escape") {
    hideSuggestions();
  }
}

function selectStation(station) {
  state.station = station;
  state.lineIndex = 0;
  state.directionIndex = 0;
  el.input.value = station.name;
  el.searchMessage.textContent = "";
  hideSuggestions();
  history.replaceState(null, "", `#${encodeURIComponent(station.name)}`);
  render();
}

/* ---------- 결과 화면 ---------- */

function renderChips(container, items, selectedIndex, onSelect, colorOf) {
  container.innerHTML = "";
  items.forEach((label, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip";
    button.textContent = label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(i === selectedIndex));
    if (colorOf) button.style.setProperty("--chip-color", colorOf(i));
    button.addEventListener("click", () => onSelect(i));
    container.append(button);
  });
}

function render() {
  const station = state.station;
  if (!station) return;
  el.result.hidden = false;

  const line = station.lines[state.lineIndex];
  const color = LINES[line.line]?.color;

  el.stationName.textContent = station.name.endsWith("역") ? station.name : `${station.name}역`;
  el.stationName.prepend(lineBadge(line.line), " ");

  el.lineChoices.hidden = station.lines.length < 2;
  renderChips(el.lineChoices, station.lines.map((l) => l.line), state.lineIndex, (i) => {
    state.lineIndex = i;
    state.directionIndex = 0;
    render();
  }, (i) => LINES[station.lines[i].line]?.color);

  if (line.type === "train") renderTrain(line, color);
  else renderStation(line);
}

// 1~8호선: 열차 혼잡도 (30분 단위, 방향·요일별)
function renderTrain(line, color) {
  const direction = line.directions[state.directionIndex];
  el.directionChoices.hidden = false;
  renderChips(el.directionChoices, line.directions.map((d) => d.label), state.directionIndex, (i) => {
    state.directionIndex = i;
    render();
  }, () => color);
  el.lineNotice.hidden = true;

  const { dayType, minutes } = currentMoment();
  el.timeLabel.textContent = `${DAY_NAMES[dayType]} · ${formatClock(minutes)} 기준${state.override ? " (직접 고른 시간)" : ""}`;

  const values = direction[dayType];
  let start = slotIndexOf(minutes);
  const outOfService = start === -1;
  if (outOfService) start = 0;
  el.serviceNotice.hidden = !outOfService;
  el.serviceNotice.textContent = "지금은 지하철 운행 시간이 아니에요. 첫차 시간대(05:30)부터 보여 드릴게요.";

  const value = values[start];
  const level = levelOf(value, DATA.levels);
  renderNow({
    level,
    slotText: `${outOfService ? "첫차 시간대" : "지금"} (${slotRange(start)}) 예상 열차 혼잡도`,
    valueText: String(Math.round(value)),
    unit: "%",
    extra: null,
  });

  el.forecastTitle.textContent = "앞으로 2시간 · 30분 단위";
  renderBars({
    count: TRAIN_BARS,
    total: SLOT_COUNT,
    start,
    outOfService,
    valueAt: (i) => values[i],
    levels: DATA.levels,
    max: TRAIN_BAR_MAX,
    unit: "%",
    labelAt: (i) => DATA.slots[i],
    ariaName: "예상 열차 혼잡도",
  });
  renderLegend(DATA.levels, "%");
}

// 그 밖의 노선: 역 붐빔 지수 (1시간 단위, 방향·요일 구분 없음)
function renderStation(line) {
  el.directionChoices.hidden = true;
  el.directionChoices.innerHTML = "";
  el.lineNotice.hidden = false;
  el.lineNotice.textContent = "이 노선은 열차 혼잡도 자료가 없어, 역 승하차 인원으로 계산한 '역 붐빔 정도'를 1시간 단위로 보여 드려요. "
    + "상·하행 방향 구분이 없고, 평일과 주말을 합친 최근 1년 평균이에요.";

  const { minutes } = currentMoment();
  el.timeLabel.textContent = `${formatClock(minutes)} 기준 · 요일 구분 없음${state.override ? " (직접 고른 시간)" : ""}`;

  let start = hourIndexOf(minutes);
  const outOfService = start === -1;
  if (outOfService) start = 0;
  el.serviceNotice.hidden = !outOfService;
  el.serviceNotice.textContent = "지금은 지하철 운행 시간이 아니에요. 첫차 시간대(05시)부터 보여 드릴게요.";

  const value = line.hourly[start];
  const level = levelOf(value, DATA.stationLevels);
  renderNow({
    level,
    slotText: `${outOfService ? "첫차 시간대" : "지금"} (${hourRange(start)}) 역 붐빔 정도`,
    valueText: String(value),
    unit: "/100",
    extra: `이 역이 가장 붐비는 시간은 ${formatHour(line.peakHour)}대예요 (100 기준).`,
  });

  el.forecastTitle.textContent = "앞으로 2시간 · 1시간 단위";
  renderBars({
    count: STATION_BARS,
    total: HOURS.length,
    start,
    outOfService,
    valueAt: (i) => line.hourly[i],
    levels: DATA.stationLevels,
    max: 100,
    unit: "",
    labelAt: (i) => `${HOURS[i]}시`,
    ariaName: "역 붐빔 정도",
  });
  renderLegend(DATA.stationLevels, "");
}

function renderNow({ level, slotText, valueText, unit, extra }) {
  el.nowCard.style.setProperty("--level-color", level.color);
  el.nowSlot.textContent = slotText;
  el.nowValue.innerHTML = "";
  const unitSpan = document.createElement("span");
  unitSpan.className = "unit";
  unitSpan.textContent = unit;
  el.nowValue.append(valueText, unitSpan);
  el.nowLevel.textContent = level.name;
  el.nowMessage.textContent = level.message;
  el.nowExtra.hidden = !extra;
  el.nowExtra.textContent = extra || "";
}

function renderBars({ count, total, start, outOfService, valueAt, levels, max, unit, labelAt, ariaName }) {
  el.bars.innerHTML = "";
  el.bars.style.setProperty("--bar-count", count);
  const end = Math.min(start + count, total);
  for (let i = start; i < end; i++) {
    const value = valueAt(i);
    const level = levelOf(value, levels);
    const shown = Math.round(value);
    const bar = document.createElement("div");
    bar.className = "bar" + (i === start ? " is-now" : "");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `${labelAt(i)} ${ariaName} ${shown}${unit}, ${level.name}`);
    const height = Math.max(3, Math.min(value, max) / max * 100);
    bar.innerHTML = `
      <span class="bar-value" style="color:${level.color}">${shown}${unit}</span>
      <span class="bar-track"><span class="bar-fill" style="height:${height}%;background:${level.color}"></span></span>
      <span class="bar-time">${i === start && !outOfService ? "지금" : labelAt(i)}</span>`;
    el.bars.append(bar);
  }
  el.forecastNote.hidden = end - start === count;
  el.forecastNote.textContent = "이후로는 운행이 끝나 예상값이 없어요.";
}

/* ---------- 시간 바꾸기 ---------- */

function toTimeValue(minutes) {
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function openTimeForm() {
  const { dayType, minutes } = currentMoment();
  el.daySelect.value = dayType;
  el.timeInput.value = toTimeValue(minutes);
  el.timeForm.hidden = false;
  el.timeToggle.setAttribute("aria-expanded", "true");
  el.timeToggle.textContent = "닫기";
}

function closeTimeForm() {
  el.timeForm.hidden = true;
  el.timeToggle.setAttribute("aria-expanded", "false");
  el.timeToggle.textContent = "시간 바꾸기";
}

function applyTimeForm() {
  const [h, m] = el.timeInput.value.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return;
  state.override = { dayType: el.daySelect.value, minutes: h * 60 + m };
  render();
}

/* ---------- 시작 ---------- */

el.input.addEventListener("input", showSuggestions);
el.input.addEventListener("keydown", onSearchKeydown);
el.input.addEventListener("blur", () => setTimeout(hideSuggestions, 100));
el.input.addEventListener("focus", () => { if (el.input.value && !state.station) showSuggestions(); });

el.timeToggle.addEventListener("click", () => (el.timeForm.hidden ? openTimeForm() : closeTimeForm()));
el.daySelect.addEventListener("change", applyTimeForm);
el.timeInput.addEventListener("change", applyTimeForm);
el.timeReset.addEventListener("click", () => {
  state.override = null;
  closeTimeForm();
  render();
});
el.timeForm.addEventListener("submit", (event) => event.preventDefault());

const fromHash = decodeURIComponent(location.hash.slice(1));
const initial = fromHash && DATA.stations.find((s) => s.name === fromHash);
if (initial) selectStation(initial);

// 시간이 흐르면 칸이 바뀌므로 1분마다 다시 그린다.
setInterval(() => { if (!state.override) render(); }, 60 * 1000);
