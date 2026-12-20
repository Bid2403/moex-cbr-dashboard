/*
 * Назначение: клиентское приложение. Содержит исходную логику дашборда
 * (календарь, карточки, таблицы, rawStore/Инспектор, сортировку и CSV),
 * а также переключение между прямыми запросами и JSON-базой GitHub.
 * Связи: index.html предоставляет DOM; css/style.css оформляет его;
 * data/market_data.json формируется scripts/fetch_data.py через GitHub Actions.
 * Режим direct сохраняет исходный механизм прямых запросов и резервных прокси.
 */

    const PROTO = "https://";

    /* =====================================================================
       ОТДЕЛЬНЫЙ БЛОК НАСТРОЕК ПО УМОЛЧАНИЮ (легко менять при необходимости)
       ===================================================================== */
    const STORAGE_KEY = "market_dashboard_settings_v1";
    const DEFAULT_SETTINGS = {
	  sparklineTooltip: true,    // подсказка с датой и значением при наведении на график
	  centerTiles: false,        // выравнивать текст в карточках по центру
      theme: "light",            // "light" | "dark" | "system"
      compactTables: true,       // компактные таблицы
      expandTables: false,       // раскрывать секции MOEX и ЦБ РФ при старте
      showSparklines: true,      // мини-графики в карточках сводки
      sparklineFill: true,       // цветная заливка нижней части мини-графика
      showDelta: true,           // изменение к предыдущему значению в карточках
      clickToCopy: true,         // копирование цифры по клику на карточку
      defaultPeriod: "curMonth", // "curMonth" | "weekSat" | "today" | "last"
      autoLoad: true,            // автозагрузка данных при открытии страницы
      csvDecimal: ",",           // "," (для Excel) или "." (для 1С / SQL)
      hideEmptyRawDays: true,    // скрывать пустые даты во вкладке "Полученные данные"
      showNetLog: false,         // показывать журнал сетевых запросов внизу страницы
      dataSourceMode: "db"         // db — JSON-база; direct — официальные источники через исходный механизм
    };



    let appSettings = loadAppSettings();

    /** Функция loadAppSettings: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function loadAppSettings() {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        return { ...DEFAULT_SETTINGS, ...(saved || {}) };
      } catch (e) {
        return { ...DEFAULT_SETTINGS };
      }
    }

    /** Функция saveAppSettings: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function saveAppSettings() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appSettings)); } catch (e) {}
    }

    /** Функция applyAllSettingsToUI: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function applyAllSettingsToUI() {
      let effectiveTheme = appSettings.theme;
      if (effectiveTheme === "system") {
        effectiveTheme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      }
      document.documentElement.setAttribute("data-theme", effectiveTheme);
	  applyTableThemeColors(effectiveTheme);
      document.body.classList.toggle("compact-tables", Boolean(appSettings.compactTables));
	  document.body.classList.toggle("center-tiles", Boolean(appSettings.centerTiles));
	  const sparkOn = Boolean(appSettings.showSparklines);
	  document.getElementById("rowSparklineFill")?.classList.toggle("is-disabled", !sparkOn);
	  document.getElementById("rowSparklineTooltip")?.classList.toggle("is-disabled", !sparkOn);

      const mapChecks = {
	    setSparklineTooltip: "sparklineTooltip",
		setCenterTiles: "centerTiles",
		setSparklineFill: "sparklineFill",
        setShowNetLog: "showNetLog",
        setCompactTables: "compactTables",
        setExpandTables: "expandTables",
        setShowSparklines: "showSparklines",
        setShowDelta: "showDelta",
        setClickToCopy: "clickToCopy",
        setAutoLoad: "autoLoad"
      };
      for (const [elId, key] of Object.entries(mapChecks)) {
        const el = document.getElementById(elId);
        if (el) el.checked = Boolean(appSettings[key]);
		
      }
      syncCustomSelectUI("ddSetTheme", appSettings.theme);
      syncCustomSelectUI("ddSetDefaultPeriod", appSettings.defaultPeriod);
      syncCustomSelectUI("ddSetCsvDecimal", appSettings.csvDecimal);
      const sourceSelect = document.getElementById("setDataSourceMode");
      if (sourceSelect) sourceSelect.value = appSettings.dataSourceMode || "db";
		const logSec = document.getElementById("netLogSection");
		if (logSec) logSec.style.display = appSettings.showNetLog ? "" : "none";
		const rawOnlyCb = document.getElementById("rawOnlyActiveDays");
		if (rawOnlyCb) rawOnlyCb.checked = Boolean(appSettings.hideEmptyRawDays);

    }
    const RU_MONTHS_NOM = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
    let calLeftYear = new Date().getFullYear();
    let calLeftMonth = new Date().getMonth();
    let calRightYear = new Date().getFullYear();
    let calRightMonth = new Date().getMonth();
    let calTempFrom = null;
    let calTempTo = null;
    let calSelectingEnd = false;
    let calIgnoreNextDocClick = false;

    /** Парсит дату ДД.ММ.ГГГГ и проверяет её реальное существование в календаре. */
    function parseStrictRuDate(str) {
      const m = String(str || "").trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
      if (!m) return null;
      const dd = Number(m[1]), mm = Number(m[2]), yyyy = Number(m[3]);
      if (yyyy < 1992 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
      const dt = new Date(yyyy, mm - 1, dd);
      if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return null;
      return `${String(yyyy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }

    /** Автоформатирование при ручном вводе диапазона дат (ДД.ММ.ГГГГ - ДД.ММ.ГГГГ). */
    function formatRangeInputMask(raw) {
      const digits = raw.replace(/\D/g, "").slice(0, 16);
      const fmtOne = (d) => {
        if (d.length <= 2) return d;
        if (d.length <= 4) return d.slice(0, 2) + "." + d.slice(2);
        return d.slice(0, 2) + "." + d.slice(2, 4) + "." + d.slice(4, 8);
      };
      if (digits.length <= 8) return fmtOne(digits);
      return fmtOne(digits.slice(0, 8)) + " - " + fmtOne(digits.slice(8));
    }

    function commitManualPeriodInput() {
      const disp = document.getElementById("dateRangeDisplay");
      const curFrom = document.getElementById("dateFrom")?.value;
      const curTo = document.getElementById("dateTo")?.value;
      if (!disp) return;

      const raw = disp.value.trim();
      const matches = raw.match(/\d{2}\.\d{2}\.\d{4}/g) || [];
      let newFrom = null, newTo = null;
      if (matches.length === 1) {
        newFrom = parseStrictRuDate(matches[0]);
        newTo = newFrom;
      } else if (matches.length >= 2) {
        newFrom = parseStrictRuDate(matches[0]);
        newTo = parseStrictRuDate(matches[1]);
      }

      if (!newFrom || !newTo) {
        syncRangeDisplayText();
        showActionToast("Некорректная дата. Формат: ДД.ММ.ГГГГ - ДД.ММ.ГГГГ", "warn");
        return;
      }
      if (newFrom > newTo) [newFrom, newTo] = [newTo, newFrom];
      if (newFrom !== curFrom || newTo !== curTo) {
        document.getElementById("dateFrom").value = newFrom;
        document.getElementById("dateTo").value = newTo;
        onPeriodChange();
        showActionToast("Период: " + fmtRuDate(newFrom) + " — " + fmtRuDate(newTo));
      } else {
        syncRangeDisplayText();
      }
    }

    function syncRangeDisplayText() {
      const f = document.getElementById("dateFrom")?.value;
      const t = document.getElementById("dateTo")?.value;
      const disp = document.getElementById("dateRangeDisplay");
      if (disp && f && t) disp.value = fmtRuDate(f) + " - " + fmtRuDate(t);
    }

    function toggleCbrCalendar(e) {
      if (e) e.stopPropagation();
      const wrap = document.getElementById("cbrRangeWrap");
      if (!wrap) return;
      const willOpen = !wrap.classList.contains("open");
      closeDropdowns();
      if (willOpen) {
        calTempFrom = document.getElementById("dateFrom")?.value || getTodayIso();
        calTempTo = document.getElementById("dateTo")?.value || calTempFrom;
        calSelectingEnd = false;
        const dFrom = new Date(calTempFrom + "T00:00:00");
        const dTo = new Date(calTempTo + "T00:00:00");
        calLeftYear = dFrom.getFullYear();
        calLeftMonth = dFrom.getMonth();
        calRightYear = dTo.getFullYear();
        calRightMonth = dTo.getMonth();
        if (calLeftYear === calRightYear && calLeftMonth === calRightMonth) {
          const nextM = new Date(calLeftYear, calLeftMonth + 1, 1);
          calRightYear = nextM.getFullYear();
          calRightMonth = nextM.getMonth();
        }
        renderCbrCalendar();
        wrap.classList.add("open");
      }
    }

    /** Независимый сдвиг месяца для левой (0) или правой (1) панели календаря. */
    function shiftCbrCalMonth(panelOffset, delta) {
      calIgnoreNextDocClick = true;
      if (panelOffset === 0) {
        const d = new Date(calLeftYear, calLeftMonth + delta, 1);
        calLeftYear = d.getFullYear();
        calLeftMonth = d.getMonth();
      } else {
        const d = new Date(calRightYear, calRightMonth + delta, 1);
        calRightYear = d.getFullYear();
        calRightMonth = d.getMonth();
      }
      renderCbrCalendar();
    }

    /** Независимый выбор месяца и года для левой (0) или правой (1) панели. */
    function setCbrCalMonthYear(panelOffset, newMonth, newYear) {
      calIgnoreNextDocClick = true;
      if (panelOffset === 0) {
        calLeftYear = Number(newYear);
        calLeftMonth = Number(newMonth);
      } else {
        calRightYear = Number(newYear);
        calRightMonth = Number(newMonth);
      }
      renderCbrCalendar();
    }

    function applyCbrCalendarRange() {
      if (calTempFrom && calTempTo) {
        const minIso = calTempFrom <= calTempTo ? calTempFrom : calTempTo;
        const maxIso = calTempFrom <= calTempTo ? calTempTo : calTempFrom;
        document.getElementById("dateFrom").value = minIso;
        document.getElementById("dateTo").value = maxIso;
        onPeriodChange();
        showActionToast("Период: " + fmtRuDate(minIso) + " — " + fmtRuDate(maxIso));
      }
      document.getElementById("cbrRangeWrap")?.classList.remove("open");
    }

    function updateCbrCalHighlight(previewEndIso) {
      const startIso = calTempFrom;
      const endIso = previewEndIso || calTempTo;
      if (!startIso || !endIso) return;
      const minIso = startIso <= endIso ? startIso : endIso;
      const maxIso = startIso <= endIso ? endIso : startIso;

      document.querySelectorAll("#cbrCalPanels .cbr-cal-day").forEach(cell => {
        const d = cell.dataset.iso;
        if (!d) return;
        cell.classList.toggle("in-range", d >= minIso && d <= maxIso);
        cell.classList.toggle("range-start", d === minIso);
        cell.classList.toggle("range-end", d === maxIso);
      });

      const hint = document.getElementById("cbrCalHint");
      if (hint) hint.textContent = fmtRuDate(minIso) + " — " + fmtRuDate(maxIso);
    }

    function onCbrCalDayHover(iso) {
      if (!calSelectingEnd || !calTempFrom) return;
      updateCbrCalHighlight(iso);
    }

    function onCbrCalDayClick(iso) {
      calIgnoreNextDocClick = true;
      if (!calSelectingEnd || iso < calTempFrom) {
        calTempFrom = iso;
        calTempTo = iso;
        calSelectingEnd = true;
      } else {
        calTempTo = iso;
        calSelectingEnd = false;
      }
      renderCbrCalendar();
    }

    function toggleCalSubSelect(e) {
      e.stopPropagation();
      const cs = e.target.closest(".custom-select");
      const wasOpen = cs.classList.contains("open");
      document.querySelectorAll(".cbr-cal-popover .custom-select.open").forEach(d => d.classList.remove("open"));
      if (!wasOpen) cs.classList.add("open");
    }

    function buildSingleMonthHtml(year, month, panelOffset) {
      const mDdId = "calMonthDd_" + panelOffset;
      const yDdId = "calYearDd_" + panelOffset;

      const monthItems = RU_MONTHS_NOM.map((mName, idx) =>
        '<button type="button"' + (idx === month ? ' class="selected"' : '') +
        ' onclick="setCbrCalMonthYear(' + panelOffset + ', ' + idx + ', ' + year + ')">' + mName + '</button>'
      ).join("");

      const curY = new Date().getFullYear();
      let yearItems = "";
      for (let y = 1992; y <= curY + 1; y++) {
        yearItems += '<button type="button"' + (y === year ? ' class="selected"' : '') +
          ' onclick="setCbrCalMonthYear(' + panelOffset + ', ' + month + ', ' + y + ')">' + y + '</button>';
      }

      const navHtml =
        '<div class="cbr-cal-nav">' +
          '<button type="button" class="cbr-cal-arrow" onclick="shiftCbrCalMonth(' + panelOffset + ', -1)" title="Предыдущий месяц">◀</button>' +
          '<div class="cbr-cal-selects">' +
            '<div class="custom-select left-align" id="' + mDdId + '">' +
              '<button type="button" class="custom-select-btn" onclick="toggleCalSubSelect(event)"><span>' + RU_MONTHS_NOM[month] + '</span><span>▾</span></button>' +
              '<div class="custom-select-menu">' + monthItems + '</div>' +
            '</div>' +
            '<div class="custom-select" id="' + yDdId + '">' +
              '<button type="button" class="custom-select-btn" onclick="toggleCalSubSelect(event)"><span>' + year + '</span><span>▾</span></button>' +
              '<div class="custom-select-menu">' + yearItems + '</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="cbr-cal-arrow" onclick="shiftCbrCalMonth(' + panelOffset + ', 1)" title="Следующий месяц">▶</button>' +
        '</div>';

      const dows = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(d => '<div class="cbr-cal-dow">' + d + '</div>').join("");

      const firstDay = new Date(year, month, 1);
      const startOffset = (firstDay.getDay() + 6) % 7;
      const gridStart = new Date(year, month, 1 - startOffset);
      const minIso = calTempFrom && calTempTo ? (calTempFrom <= calTempTo ? calTempFrom : calTempTo) : calTempFrom;
      const maxIso = calTempFrom && calTempTo ? (calTempFrom <= calTempTo ? calTempTo : calTempFrom) : calTempTo;

      let cellsHtml = "";
      for (let i = 0; i < 42; i++) {
        const cur = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const iso = cur.getFullYear() + "-" + String(cur.getMonth() + 1).padStart(2, "0") + "-" + String(cur.getDate()).padStart(2, "0");
        const isOther = cur.getMonth() !== month;
        const isStart = iso === minIso;
        const isEnd = iso === maxIso;
        const inRange = minIso && maxIso && iso >= minIso && iso <= maxIso;
        const cls = [
          "cbr-cal-day",
          isOther ? "other-month" : "",
          inRange ? "in-range" : "",
          isStart ? "range-start" : "",
          isEnd ? "range-end" : ""
        ].filter(Boolean).join(" ");
        cellsHtml += tag(
          "div",
          'class="' + cls + '" data-iso="' + iso + '" onmouseenter="onCbrCalDayHover(\'' + iso + '\')" onclick="onCbrCalDayClick(\'' + iso + '\')"',
          String(cur.getDate())
        );
      }
      return tag("div", 'class="cbr-cal-month"', navHtml + tag("div", 'class="cbr-cal-grid"', dows + cellsHtml));
    }

    function renderCbrCalendar() {
      const panels = document.getElementById("cbrCalPanels");
      const hint = document.getElementById("cbrCalHint");
      if (!panels) return;
      panels.innerHTML =
        buildSingleMonthHtml(calLeftYear, calLeftMonth, 0) +
        buildSingleMonthHtml(calRightYear, calRightMonth, 1);
      if (hint && calTempFrom && calTempTo) {
        const minIso = calTempFrom <= calTempTo ? calTempFrom : calTempTo;
        const maxIso = calTempFrom <= calTempTo ? calTempTo : calTempFrom;
        hint.textContent = fmtRuDate(minIso) + " — " + fmtRuDate(maxIso);
      }
    }

    /* =====================================================================
       КАЛЕНДАРЬ И РУЧНОЙ ВВОД ДАТЫ В БЛОКЕ «СВОДНАЯ ИНФОРМАЦИЯ»
       ===================================================================== */
    let sumCalYear = new Date().getFullYear();
    let sumCalMonth = new Date().getMonth();

    function toggleSummaryCalendar(e) {
      if (e) e.stopPropagation();
      const wrap = document.getElementById("summaryRangeWrap");
      const { minDt, maxDt } = getSummaryBounds();
      if (!wrap || !minDt || !maxDt) return;
      const willOpen = !wrap.classList.contains("open");
      closeDropdowns();
      if (willOpen) {
        const curIso = document.getElementById("summaryDate")?.value || maxDt;
        const d = new Date(curIso + "T00:00:00");
        sumCalYear = d.getFullYear();
        sumCalMonth = d.getMonth();
        renderSummaryCalendar();
        wrap.classList.add("open");
      }
    }

    function shiftSummaryCalMonth(delta) {
      calIgnoreNextDocClick = true;
      const d = new Date(sumCalYear, sumCalMonth + delta, 1);
      sumCalYear = d.getFullYear();
      sumCalMonth = d.getMonth();
      renderSummaryCalendar();
    }

    function setSummaryCalMonthYear(newMonth, newYear) {
      calIgnoreNextDocClick = true;
      sumCalYear = Number(newYear);
      sumCalMonth = Number(newMonth);
      renderSummaryCalendar();
    }

    function onSummaryCalDayClick(iso) {
      const { minDt, maxDt } = getSummaryBounds();
      if (!minDt || !maxDt || iso < minDt || iso > maxDt) return;
      document.getElementById("summaryDate").value = iso;
      document.getElementById("summaryRangeWrap")?.classList.remove("open");
      renderLastDealSummary();
      showActionToast("Сводка за " + fmtRuDate(iso));
    }

    function renderSummaryCalendar() {
      const container = document.getElementById("summaryCalPanel");
      if (!container) return;
      const { minDt, maxDt } = getSummaryBounds();
      const selectedIso = document.getElementById("summaryDate")?.value || maxDt;
      const minY = minDt ? Number(minDt.slice(0, 4)) : 1992;
      const maxY = maxDt ? Number(maxDt.slice(0, 4)) : new Date().getFullYear();

      const monthItems = RU_MONTHS_NOM.map((mName, idx) =>
        tag("button", 'type="button"' + (idx === sumCalMonth ? ' class="selected"' : '') + ' onclick="setSummaryCalMonthYear(' + idx + ', ' + sumCalYear + ')"', mName)
      ).join("");

      let yearItems = "";
      for (let y = minY; y <= maxY; y++) {
        yearItems += tag("button", 'type="button"' + (y === sumCalYear ? ' class="selected"' : '') + ' onclick="setSummaryCalMonthYear(' + sumCalMonth + ', ' + y + ')"', String(y));
      }

      const navHtml = tag("div", 'class="cbr-cal-nav"',
        tag("button", 'type="button" class="cbr-cal-arrow" onclick="shiftSummaryCalMonth(-1)" title="Предыдущий месяц"', "◀") +
        tag("div", 'class="cbr-cal-selects"',
          tag("div", 'class="custom-select left-align" id="sumCalMonthDd"',
            tag("button", 'type="button" class="custom-select-btn" onclick="toggleCalSubSelect(event)"', tag("span", "", RU_MONTHS_NOM[sumCalMonth]) + tag("span", "", "▾")) +
            tag("div", 'class="custom-select-menu"', monthItems)
          ) +
          tag("div", 'class="custom-select" id="sumCalYearDd"',
            tag("button", 'type="button" class="custom-select-btn" onclick="toggleCalSubSelect(event)"', tag("span", "", String(sumCalYear)) + tag("span", "", "▾")) +
            tag("div", 'class="custom-select-menu"', yearItems)
          )
        ) +
        tag("button", 'type="button" class="cbr-cal-arrow" onclick="shiftSummaryCalMonth(1)" title="Следующий месяц"', "▶")
      );

      const dows = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(d => tag("div", 'class="cbr-cal-dow"', d)).join("");
      const firstDay = new Date(sumCalYear, sumCalMonth, 1);
      const startOffset = (firstDay.getDay() + 6) % 7;
      const gridStart = new Date(sumCalYear, sumCalMonth, 1 - startOffset);

      let cellsHtml = "";
      for (let i = 0; i < 42; i++) {
        const cur = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const iso = cur.getFullYear() + "-" + String(cur.getMonth() + 1).padStart(2, "0") + "-" + String(cur.getDate()).padStart(2, "0");
        const isOther = cur.getMonth() !== sumCalMonth;
        const isDisabled = !minDt || !maxDt || iso < minDt || iso > maxDt;
        const isSel = iso === selectedIso;
        const cls = [
          "cbr-cal-day",
          isOther ? "other-month" : "",
          isDisabled ? "disabled-day" : "",
          isSel ? "range-start range-end" : ""
        ].filter(Boolean).join(" ");
        cellsHtml += tag("div", 'class="' + cls + '" data-iso="' + iso + '" onclick="onSummaryCalDayClick(\'' + iso + '\')"', String(cur.getDate()));
      }

      container.innerHTML = tag("div", 'class="cbr-cal-month"', navHtml + tag("div", 'class="cbr-cal-grid"', dows + cellsHtml));
    }

function commitManualSummaryDateInput() {
const disp = document.getElementById("summaryDateDisplay");
const inp = document.getElementById("summaryDate");
const { minDt, maxDt } = getSummaryBounds();
if (!disp || !inp || !minDt || !maxDt) return;
const parsed = parseStrictRuDate(disp.value);
if (!parsed || parsed < minDt || parsed > maxDt) {
disp.value = inp.value ? fmtRuDate(inp.value) : "—";
showActionToast("Укажите дату в пределах периода: " + fmtRuDate(minDt) + " — " + fmtRuDate(maxDt), "warn");
return;
}
inp.value = parsed;
renderLastDealSummary();
showActionToast("Сводка за " + fmtRuDate(parsed));
}

    /** Функция updateSetting: выполняет соответствующий этап клиентского дашборда.

     * Параметры: key, value. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function updateSetting(key, value) {

      appSettings[key] = value;
       if ((key === "sparklineFill" || key === "sparklineTooltip") && value) {
        appSettings.showSparklines = true;
      }

      saveAppSettings();
      applyAllSettingsToUI();
      if (key === "dataSourceMode") showNotificationToast("Источник данных изменён",
        value === "db" ? "Используется JSON-база GitHub." : "Используются прямые источники MOEX / ЦБ РФ.", "ok", 3000);

      if (key === "expandTables") {
        document.querySelectorAll("#tab-summary .section-card.collapsible").forEach(sec => {
          sec.classList.toggle("collapsed", !value);
        });
      }
      if (["showSparklines", "sparklineFill", "sparklineTooltip", "showDelta", "clickToCopy"].includes(key)) {
        renderLastDealSummary();
      }
      requestAnimationFrame(() => {
        syncStickyTop();
        rebuildFloatingRawHeader();
      });
      const settingNames = {
        sparklineFill: value ? "Заливка под графиком: включена" : "Заливка под графиком: выключена",
        sparklineTooltip: value ? "Подсказка на графике: включена" : "Подсказка на графике: выключена",
        centerTiles: value ? "Выравнивание карточек: по центру" : "Выравнивание карточек: по левому краю",
        showNetLog: value ? "Журнал запросов: показан" : "Журнал запросов: скрыт",
        theme: { system: "Тема: системная", light: "Тема: светлая", dark: "Тема: тёмная" },
        compactTables: value ? "Компактные таблицы: включены" : "Компактные таблицы: выключены",
        expandTables: value ? "Таблицы на главной: раскрыты" : "Таблицы на главной: свёрнуты",
        showSparklines: value ? "Мини-графики: включены" : "Мини-графики: скрыты",
        showDelta: value ? "Изменение к прошлому дню: включено" : "Изменение к прошлому дню: скрыто",
        clickToCopy: value ? "Копирование по клику: включено" : "Копирование по клику: выключено",
        defaultPeriod: { curMonth: "При старте: Месяц", weekSat: "При старте: Неделя", today: "При старте: Сегодня", last: "При старте: Запоминать период" },
        autoLoad: value ? "Автозагрузка при старте: включена" : "Автозагрузка при старте: выключена",
        csvDecimal: value === "." ? "Разделитель CSV: точка (84.52)" : "Разделитель CSV: запятая (84,52)"
      };
      const msg = typeof settingNames[key] === "object" ? settingNames[key][value] : settingNames[key];
      if (msg) showActionToast(msg);

    }

    /** Функция resetSettings: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function resetSettings() {
      appSettings = { ...DEFAULT_SETTINGS };
      saveAppSettings();
      applyAllSettingsToUI();
      document.querySelectorAll("#tab-summary .section-card.collapsible").forEach(sec => {
        sec.classList.toggle("collapsed", !appSettings.expandTables);
      });
      renderLastDealSummary();
      requestAnimationFrame(() => {
        syncStickyTop();
        rebuildFloatingRawHeader();
      });
showActionToast("Настройки сброшены по умолчанию");
    }

    /** Функция openSettingsDrawer: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function openSettingsDrawer() {
      applyAllSettingsToUI();
      document.getElementById("drawerBackdrop")?.classList.add("open");
      document.getElementById("settingsDrawer")?.classList.add("open");
    }

    /** Функция closeSettingsDrawer: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function closeSettingsDrawer() {
      document.getElementById("drawerBackdrop")?.classList.remove("open");
      document.getElementById("settingsDrawer")?.classList.remove("open");
    }

        let singleToastHideTimer = null;
    let singleToastCleanupTimer = null;

    /** Функция showNotificationToast: выполняет соответствующий этап клиентского дашборда.

     * Параметры: title, desc, level = "info", durationMs = 2400. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function showNotificationToast(title, desc, level = "info", durationMs = 2400) {
      const stack = document.getElementById("toastStack");
      if (!stack) return;
      const icons = { info: "i", ok: "✓", warn: "!", err: "✕" };

      let card = document.getElementById("singleToastCard");
      if (!card) {
        card = document.createElement("div");
        card.id = "singleToastCard";
        stack.innerHTML = "";
        stack.appendChild(card);
      }

      clearTimeout(singleToastHideTimer);
      clearTimeout(singleToastCleanupTimer);

      card.className = "toast-card copy-toast " + level;
      card.innerHTML =
        '<div class="toast-ico">' + (icons[level] || "i") + '</div>' +
        '<div class="toast-content">' +
          '<div class="toast-title">' + escapeHtml(title) + '</div>' +
          (desc ? '<div class="toast-desc">' + escapeHtml(desc) + '</div>' : '') +
        '</div>';

      requestAnimationFrame(() => card.classList.add("show"));

      singleToastHideTimer = setTimeout(() => {
        card.classList.remove("show");
        singleToastCleanupTimer = setTimeout(() => {
          if (card && card.parentNode && !card.classList.contains("show")) {
            card.parentNode.removeChild(card);
          }
        }, 220);
      }, durationMs);
    }

    /** Функция showActionToast: выполняет соответствующий этап клиентского дашборда.

     * Параметры: msg, level = "info". Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function showActionToast(msg, level = "info") {
      if (!msg) return;
      const idx = msg.indexOf(":");
      if (idx > 0 && idx < 32) {
        const title = msg.slice(0, idx).trim();
        const desc = msg.slice(idx + 1).trim();
        const autoLevel = /ошибк|сбой/i.test(title) ? "err" : (/предупреж|частич|останов/i.test(title) ? "warn" : (/успеш|готово|скопир/i.test(title + desc) ? "ok" : level));
        showNotificationToast(title, desc, autoLevel);
      } else {
        const autoLevel = /ошибк|сбой/i.test(msg) ? "err" : (/предупреж|частич/i.test(msg) ? "warn" : (/успеш|готово|скрыты|показаны|сброшены/i.test(msg) ? "ok" : level));
        showNotificationToast("Уведомление", msg, autoLevel);
      }
    }

    /** Функция copyTileValue: выполняет соответствующий этап клиентского дашборда.

     * Параметры: rawNumStr, displayStr, labelText. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function copyTileValue(rawNumStr, displayStr, labelText) {
      if (!appSettings.clickToCopy || !rawNumStr || rawNumStr === "—") return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(rawNumStr).catch(() => {});
      }
      const desc = labelText ? (labelText + ": " + displayStr) : displayStr;
      showNotificationToast("Скопировано в буфер", desc, "ok", 2200);
    }

    const MOEX_HOST = PROTO + ["iss", "moex", "com"].join(".");
    const CBR_HOST  = PROTO + ["www", "cbr", "ru"].join(".");
    const CAL_HOST  = PROTO + ["isdayoff", "ru"].join(".");

    const GAS_EXEC_URL = PROTO + ["script", "google", "com"].join(".") +
      "/macros/s/AKfycbxmWccLARsRUCMB8LGch2WYXEO6DQo2pCV3jowxGqQAJodRlZMBcOKFjaEWlNWmjPgvHA/exec";

    /** Функция buildGasProxy: выполняет соответствующий этап клиентского дашборда.

     * Параметры: targetUrl. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildGasProxy(targetUrl) {
      const u = new URL(GAS_EXEC_URL);
      u.searchParams.set("url", targetUrl);
      return u.toString();
    }
    /** Функция buildWorkerProxy: выполняет соответствующий этап клиентского дашборда.
     * Параметры: targetUrl. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function buildWorkerProxy(targetUrl) {
      const u = new URL(PROTO + ["cbr-proxy", "bid2403", "workers", "dev"].join(".") + "/");
      u.searchParams.set("url", targetUrl);
      return u.toString();
    }

    const CBR_PROXIES = [
      { name: "Cloudflare Worker", build: buildWorkerProxy },
      { name: "Google Script",     build: buildGasProxy }
    ];
    const MOEX_PROXIES = [
      { name: "Cloudflare Worker", build: buildWorkerProxy },
      { name: "Google Script",     build: buildGasProxy }
    ];
    let currentCbrProxyIndex = 0;

    const TICKERS = [
      { sec: "SBER", name: "Сбербанк" },
      { sec: "AFLT", name: "Аэрофлот" },
      { sec: "DOMRF", name: "ДОМ.РФ" },
      { sec: "VTBR", name: "ВТБ" }
    ];
    const CURRENCIES = [
      { key: "USD", code: "USD", valuteId: "R01235", decimals: 4, label: "USD-840", name: "Доллар США" },
      { key: "EUR", code: "EUR", valuteId: "R01239", decimals: 4, label: "EUR-978", name: "Евро" },
      { key: "GBP", code: "GBP", valuteId: "R01035", decimals: 4, label: "GBP-826", name: "Фунт стерлингов" },
      { key: "CNY", code: "CNY", valuteId: "R01375", decimals: 4, label: "CNY-156", name: "Китайский юань" },
      { key: "JPY", code: "JPY", valuteId: "R01820", decimals: 6, label: "JPY-392", name: "Японская иена" }
    ];

    const RAW_INDICATORS = [
      { id: "keyRate",    label: "Ключевая ставка", group: "ЦБ РФ", decimals: 2 },
      { id: "ruonia",     label: "RUONIA",          group: "ЦБ РФ", decimals: 2 },
      { id: "RUSFARCN1W", label: "RUSFARCN1W",      group: "MOEX",  decimals: 2 },
      { id: "USD",        label: "USD (Доллар)",    group: "ЦБ РФ", decimals: 4 },
      { id: "EUR",        label: "EUR (Евро)",      group: "ЦБ РФ", decimals: 4 },
      { id: "GBP",        label: "GBP (Фунт)",      group: "ЦБ РФ", decimals: 4 },
      { id: "CNY",        label: "CNY (Юань)",      group: "ЦБ РФ", decimals: 4 },
      { id: "JPY",        label: "JPY (Иена)",      group: "ЦБ РФ", decimals: 6 },
      { id: "gold",       label: "Золото",          group: "ЦБ РФ", decimals: 2 },
      { id: "SBER",       label: "SBER (Сбербанк)", group: "MOEX",  decimals: 3 },
      { id: "AFLT",       label: "AFLT (Аэрофлот)", group: "MOEX",  decimals: 3 },
      { id: "DOMRF",      label: "DOMRF (ДОМ.РФ)",  group: "MOEX",  decimals: 3 },
      { id: "VTBR",       label: "VTBR (ВТБ)",      group: "MOEX",  decimals: 3 }
    ];

    const RAW_CHIP_GROUPS = [
      { title: "Ставки",          ids: ["keyRate", "ruonia", "RUSFARCN1W"] },
      { title: "Валюты и золото", ids: ["USD", "EUR", "GBP", "CNY", "JPY", "gold"] },
      { title: "Акции",           ids: ["SBER", "AFLT", "DOMRF", "VTBR"] }
    ];
    const API_FIELD_LABELS = {
      Date: "Дата установления ЦБ", EffectiveDate: "Дата начала действия",
      TRADEDATE: "Дата торгов на бирже", BOARDID: "Код режима торгов",
      SECID: "Биржевой тикер", SHORTNAME: "Краткое наименование",
      OPEN: "Цена открытия, ₽", LOW: "Минимальная цена дня, ₽",
      HIGH: "Максимальная цена дня, ₽", CLOSE: "Цена закрытия, ₽",
      WAPRICE: "Средневзвешенная цена, ₽", LEGALCLOSEPRICE: "Официальная цена закрытия, ₽",
      MARKETPRICE2: "Рыночная цена (2), ₽", MARKETPRICE3: "Рыночная цена (3), ₽",
      ADMITTEDQUOTE: "Признаваемая котировка, ₽",
      MP2VALTRD: "Объём для расчёта рын. цены 2, ₽",
      MARKETPRICE3TRADESVALUE: "Объём для расчёта рын. цены 3, ₽",
      ADMITTEDVALUE: "Объём для признаваемой котировки, ₽",
      WAVAL: "Объём для средневзв. цены, ₽", TRADINGSESSION: "Торговая сессия",
      YIELD: "Доходность / ставка индекса, %", CAPITALIZATION: "Капитализация индекса, ₽",
      DIVISOR: "Делитель индекса", VOLUME: "Объём торгов, шт. (лотов)",
      VALUE: "Оборот торгов (сумма сделок), ₽", NUMTRADES: "Количество сделок, шт.",
      Nominal: "Номинал валюты, ед.", Value: "Официальный курс за номинал, ₽",
      VunitRate: "Курс за 1 единицу валюты, ₽", Code: "Код драгоценного металла",
      Buy: "Учётная цена покупки ЦБ, ₽/г", Sell: "Цена продажи ЦБ, ₽/г",
      KeyRate: "Ключевая ставка ЦБ, % годовых", D0: "Дата ставки RUONIA",
      ruo: "Ставка RUONIA, % годовых", vol: "Объём сделок RUONIA, млрд ₽",
      T: "Количество сделок RUONIA, шт.", min: "Минимальная ставка сделок, %",
      max: "Максимальная ставка сделок, %", P25: "25-й процентиль ставок, %",
      P75: "75-й процентиль ставок, %", DateUpdate: "Дата публикации ЦБ РФ",
      ruoniaDate: "Дата ставки RUONIA", ruoniaRate: "Ставка RUONIA, % годовых",
      ruoniaVolume: "Объём сделок RUONIA, млрд ₽", ruoniaTrades: "Количество сделок RUONIA, шт.",
      ruoniaMin: "Минимальная ставка сделок, %", ruoniaMax: "Максимальная ставка сделок, %",
      ruoniaP25: "25-й процентиль ставок, %", ruoniaP75: "75-й процентиль ставок, %",
      ruoniaPubDate: "Дата публикации ЦБ РФ"
    };

    const RUONIA_HTML_COLUMNS = [
      { key: "ruoniaDate",    label: "Дата ставки RUONIA" },
      { key: "ruoniaRate",    label: "Ставка RUONIA, % годовых" },
      { key: "ruoniaVolume",  label: "Объём сделок RUONIA, млрд ₽" },
      { key: "ruoniaTrades",  label: "Количество сделок RUONIA, шт." },
      { key: "ruoniaMin",     label: "Минимальная ставка сделок, %" },
      { key: "ruoniaMax",     label: "Максимальная ставка сделок, %" },
      { key: "ruoniaP25",     label: "25-й процентиль ставок, %" },
      { key: "ruoniaP75",     label: "75-й процентиль ставок, %" },
      { key: "ruoniaPubDate", label: "Дата публикации ЦБ РФ" }
    ];

    /** Функция getFieldRussianLabel: выполняет соответствующий этап клиентского дашборда.

     * Параметры: key. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function getFieldRussianLabel(key) { return API_FIELD_LABELS[key] || ("Показатель (" + key + ")"); }

    const RU_FIXED_HOLIDAYS = new Set([
      "01-01", "01-02", "01-03", "01-04", "01-05", "01-06", "01-07", "01-08",
      "02-23", "03-08", "05-01", "05-09", "06-12", "11-04"
    ]);
    let moexRows = [];
    let cbrRows = [];
    let lastDealRow = null;
    let lastMoexTradeDate = null;
    let activeRawIndicator = "keyRate";
    let activeRawGroupIndex = 0;
    const lastRouteInfo = { cbr: "—", moex: "—" };

    const rawStore = {
      keyRate:    { byDate: new Map(), source: "—" },
      ruonia:     { byDate: new Map(), source: "—" },
      RUSFARCN1W: { byDate: new Map(), source: "—" },
      USD:        { byDate: new Map(), source: "—" },
      EUR:        { byDate: new Map(), source: "—" },
      GBP:        { byDate: new Map(), source: "—" },
      CNY:        { byDate: new Map(), source: "—" },
      JPY:        { byDate: new Map(), source: "—" },
      gold:       { byDate: new Map(), source: "—" },
      SBER:       { byDate: new Map(), source: "—" },
      AFLT:       { byDate: new Map(), source: "—" },
      DOMRF:      { byDate: new Map(), source: "—" },
      VTBR:       { byDate: new Map(), source: "—" }
    };

    window.addEventListener("scroll", () => {
      const header = document.getElementById("appHeader");
      const topBtn = document.getElementById("scrollTopBtn");
      const y = window.scrollY;
      if (header) {
        if (y > 4) header.classList.add("scrolled");
        else header.classList.remove("scrolled");
        header.classList.remove("mobile-compact");
      }
      if (topBtn) {
        if (y > 240) topBtn.classList.add("visible");
        else topBtn.classList.remove("visible");
      }
    });


    /** Функция scrollToTop: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function scrollToTop() { window.scrollTo({ top: 0, behavior: "smooth" }); }

    /** Функция syncStickyTop: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function syncStickyTop() {
      const header = document.getElementById("appHeader");
      const tabsEl = document.getElementById("appTabs") || document.querySelector(".header-tabs");
      const isMobile = window.innerWidth <= 700;
      const headerBottom = header ? (header.offsetHeight + 12) : 78;
      document.documentElement.style.setProperty("--tabs-top", (isMobile ? 0 : headerBottom) + "px");

      const tabsH = tabsEl ? tabsEl.offsetHeight : 46;
      const topH = isMobile
        ? tabsH
        : (headerBottom + tabsH);
      document.documentElement.style.setProperty("--sticky-top", topH + "px");

      const openSecHead = document.querySelector("#tab-summary .section-card.collapsible:not(.collapsed) > .sec-head");
      const secHeadH = openSecHead ? openSecHead.offsetHeight : 58;
      document.documentElement.style.setProperty("--thead-top", (topH + secHeadH + 6) + "px");

      const rawHead = document.getElementById("rawStickyHead");
      const rawHeadH = rawHead ? rawHead.offsetHeight : 105;
      document.documentElement.style.setProperty("--raw-thead-top", (topH + rawHeadH + 6) + "px");
    }
    window.addEventListener("resize", syncStickyTop);
    /** Функция toggleDropdown: выполняет соответствующий этап клиентского дашборда.
     * Параметры: e. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function toggleDropdown(e) {
      e.stopPropagation();
      const dd = e.target.closest(".dropdown");
      const wasOpen = dd.classList.contains("open");
      closeDropdowns();
      if (!wasOpen) dd.classList.add("open");
    }
    /** Функция closeDropdowns: выполняет соответствующий этап клиентского дашборда.
     * Параметры: нет. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function closeDropdowns() {
      document.querySelectorAll(".dropdown.open, .custom-select.open, .date-range-wrap.open").forEach(d => d.classList.remove("open"));
    }
    document.addEventListener("click", (e) => {
      if (calIgnoreNextDocClick) {
        calIgnoreNextDocClick = false;
        return;
      }
      if (!e.target.closest(".dropdown") && !e.target.closest(".custom-select") && !e.target.closest(".date-range-wrap")) {
        closeDropdowns();
      }
    });


    /** Функция toggleCustomSelect: выполняет соответствующий этап клиентского дашборда.


     * Параметры: e. Логика: использует переданные значения и состояние приложения,


     * взаимодействует с DOM/данными согласно назначению функции.


     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */


    function toggleCustomSelect(e) {
      e.stopPropagation();
      const cs = e.target.closest(".custom-select");
      const wasOpen = cs.classList.contains("open");
      closeDropdowns();
      if (!wasOpen) {
        cs.classList.remove("drop-up");
        cs.classList.add("open");
        const menu = cs.querySelector(".custom-select-menu");
        if (menu) {
          const rect = menu.getBoundingClientRect();
          if (rect.bottom > window.innerHeight - 14) {
            cs.classList.add("drop-up");
          }
        }
      }
    }

    /** Функция selectCustomOption: выполняет соответствующий этап клиентского дашборда.

     * Параметры: ddId, settingKey, val, labelText. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function selectCustomOption(ddId, settingKey, val, labelText) {
      closeDropdowns();
      syncCustomSelectUI(ddId, val, labelText);
      updateSetting(settingKey, val);
    }

    /** Функция syncCustomSelectUI: выполняет соответствующий этап клиентского дашборда.

     * Параметры: ddId, val, labelText. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function syncCustomSelectUI(ddId, val, labelText) {
      const dd = document.getElementById(ddId);
      if (!dd) return;
      const lbl = dd.querySelector("button span:first-child");
      if (lbl && labelText) lbl.textContent = labelText;
      dd.querySelectorAll(".custom-select-menu button").forEach(btn => {
        const isSel = btn.dataset.val === String(val);
        btn.classList.toggle("selected", isSel);
        if (isSel && lbl && !labelText) lbl.textContent = btn.textContent;
      });
    }

    /** Функция toggleAccordion: выполняет соответствующий этап клиентского дашборда.

     * Параметры: btn, e. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function toggleAccordion(btn, e) {
      if (e) e.stopPropagation();
      if (!btn) return;
      const section = btn.closest(".collapsible");
      if (section) section.classList.toggle("collapsed");
      requestAnimationFrame(() => {
        syncStickyTop();
        rebuildFloatingRawHeader();
      });
    }

    /** Функция isAbortError: выполняет соответствующий этап клиентского дашборда.

     * Параметры: error. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function isAbortError(error) { return error && (error.name === "AbortError" || /отмен/i.test(error.message || "")); }

    /** Функция fetchTextWithTimeout: выполняет соответствующий этап клиентского дашборда.

     * Параметры: url, options = {}, timeoutMs = 15000. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function fetchTextWithTimeout(url, options = {}, timeoutMs = 15000) {
      const controller = new AbortController();
      const externalSignal = options.signal;
      const abortFromParent = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else externalSignal.addEventListener("abort", abortFromParent, { once: true });
      }
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error("HTTP " + response.status);
        return await response.text();
      } catch (error) {
        if (externalSignal && externalSignal.aborted) {
          const cancelled = new Error("Загрузка отменена");
          cancelled.name = "AbortError";
          throw cancelled;
        }
        if (error.name === "AbortError") throw new Error("Таймаут (" + (timeoutMs / 1000) + " сек)");
        throw error;
      } finally {
        clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener("abort", abortFromParent);
      }
    }

    /** Функция fetchViaProxyList: выполняет соответствующий этап клиентского дашборда.

     * Параметры: targetUrl, options, proxies, timeoutMs, kind. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function fetchViaProxyList(targetUrl, options, proxies, timeoutMs, kind) {
      const errors = [];
      const startIdx = kind === "cbr" ? currentCbrProxyIndex : 0;
      for (let attempt = 0; attempt < proxies.length; attempt++) {
        const idx = (startIdx + attempt) % proxies.length;
        const proxy = proxies[idx];
        try {
          const text = await fetchTextWithTimeout(proxy.build(targetUrl), options, timeoutMs);
          if (kind === "cbr") currentCbrProxyIndex = idx;
          lastRouteInfo[kind] = proxy.name;
          return text;
        } catch (e) {
          if (isAbortError(e) || (options.signal && options.signal.aborted)) throw e;
          errors.push(proxy.name + ": " + e.message);
        }
      }
      throw new Error("Все прокси недоступны (" + errors.join(" | ") + ")");
    }

     const netLogs = [];
    let moexDirectFailed = false;
    let moexJsonpFailed = false;


    /** Функция addNetLog: выполняет соответствующий этап клиентского дашборда.


     * Параметры: level, source, msg. Логика: использует переданные значения и состояние приложения,


     * взаимодействует с DOM/данными согласно назначению функции.


     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */


    function addNetLog(level, source, msg) {
      const now = new Date();
      const ts = String(now.getHours()).padStart(2, "0") + ":" +
                 String(now.getMinutes()).padStart(2, "0") + ":" +
                 String(now.getSeconds()).padStart(2, "0") + "." +
                 String(now.getMilliseconds()).padStart(3, "0");
      netLogs.push({ ts, level, source, msg });
      if (netLogs.length > 250) netLogs.shift();

      const badge = document.getElementById("netLogBadge");
      if (badge) {
        badge.textContent = netLogs.length + " зап.";
        if (level === "err") badge.className = "status-pill err";
        else if (level === "ok" && !netLogs.some(x => x.level === "err")) badge.className = "status-pill ok";
      }

      const box = document.getElementById("netLogBox");
      if (box) {
        box.innerHTML = netLogs.map(item => {
          const cls = item.level === "err" ? "log-err" : (item.level === "warn" ? "log-warn" : (item.level === "ok" ? "log-ok" : "log-info"));
          return '<span class="' + cls + '">[' + item.ts + '] [' + escapeHtml(item.source) + '] ' + escapeHtml(item.msg) + '</span>';
        }).join("\n");
        box.scrollTop = box.scrollHeight;
      }
    }

    /** Функция clearNetLog: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function clearNetLog() {
      netLogs.length = 0;
      const box = document.getElementById("netLogBox");
      if (box) box.textContent = "Журнал очищен.";
      const badge = document.getElementById("netLogBadge");
      if (badge) { badge.className = "status-pill"; badge.textContent = "0 записей"; }
      showActionToast("Журнал запросов очищен");
    }

    /** Функция copyNetLog: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function copyNetLog() {
      if (!netLogs.length) return showActionToast("Журнал пуст");
      const text = netLogs.map(i => "[" + i.ts + "] [" + i.source + "] " + i.msg).join("\n");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
      showActionToast("Лог скопирован в буфер (" + netLogs.length + " строк)");
    }

    /** Функция fetchViaProxyListLogged: выполняет соответствующий этап клиентского дашборда.

     * Параметры: targetUrl, options, proxies, timeoutMs, kind. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function fetchViaProxyListLogged(targetUrl, options, proxies, timeoutMs, kind) {
      const errors = [];
      const shortUrl = targetUrl.replace(/^https?:\/\//, "").slice(0, 75);
      const startIdx = kind === "cbr" ? currentCbrProxyIndex : 0;
      for (let attempt = 0; attempt < proxies.length; attempt++) {
        const idx = (startIdx + attempt) % proxies.length;
        const proxy = proxies[idx];
        const t0 = performance.now();
        try {
          addNetLog("info", kind.toUpperCase(), "Запрос через " + proxy.name + " -> " + shortUrl);
                   const text = await fetchTextWithTimeout(proxy.build(targetUrl), options, timeoutMs);
          const isHtmlExpected = targetUrl.includes("/hd_base/");
          if (!text || text.includes("Proxy Error") || text.includes("://google.com") || (!isHtmlExpected && text.trim().startsWith("<!DOCTYPE"))) {
            throw new Error("Некорректный ответ (" + text.slice(0, 60).replace(/\s+/g, " ") + ")");
          }

          if (kind === "cbr") currentCbrProxyIndex = idx;
          lastRouteInfo[kind] = proxy.name;
          const ms = Math.round(performance.now() - t0);
          addNetLog("ok", kind.toUpperCase(), "Успех через " + proxy.name + " (" + ms + " мс, " + text.length + " байт)");
          return text;
        } catch (e) {
          if (isAbortError(e) || (options.signal && options.signal.aborted)) {
            addNetLog("warn", kind.toUpperCase(), "Запрос отменён (" + proxy.name + ")");
            throw e;
          }
          const ms = Math.round(performance.now() - t0);
          addNetLog("err", kind.toUpperCase(), "Сбой " + proxy.name + " (" + ms + " мс): " + e.message);
          errors.push(proxy.name + ": " + e.message);
        }
      }
      throw new Error("Все прокси недоступны (" + errors.join(" | ") + ")");
    }

    /** Функция fetchMoexJsonp: выполняет соответствующий этап клиентского дашборда.

     * Параметры: targetUrl, options = {}, timeoutMs = 10000. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function fetchMoexJsonp(targetUrl, options = {}, timeoutMs = 10000) {
      return new Promise((resolve, reject) => {
        if (options.signal && options.signal.aborted) {
          const err = new Error("Загрузка отменена");
          err.name = "AbortError";
          return reject(err);
        }
        const cbName = "__moex_cb_" + Date.now() + "_" + Math.floor(Math.random() * 100000);
        const u = new URL(targetUrl);
        u.searchParams.set("callback", cbName);

        const script = document.createElement("script");
        let done = false;

        const cleanup = () => {
          delete window[cbName];
          if (script.parentNode) script.parentNode.removeChild(script);
          clearTimeout(timer);
          if (options.signal) options.signal.removeEventListener("abort", onAbort);
        };

        const onAbort = () => {
          if (done) return;
          done = true;
          cleanup();
          const err = new Error("Загрузка отменена");
          err.name = "AbortError";
          reject(err);
        };

        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          cleanup();
          reject(new Error("Таймаут JSONP (" + (timeoutMs / 1000) + " сек)"));
        }, timeoutMs);

        if (options.signal) options.signal.addEventListener("abort", onAbort, { once: true });

        window[cbName] = (data) => {
          if (done) return;
          done = true;
          cleanup();
          resolve(JSON.stringify(data));
        };

        script.onerror = () => {
          if (done) return;
          done = true;
          cleanup();
          reject(new Error("Ошибка загрузки JSONP-скрипта MOEX"));
        };

        script.src = u.toString();
        document.head.appendChild(script);
      });
    }

    /** Функция smartFetch: выполняет соответствующий этап клиентского дашборда.

     * Параметры: targetUrl, options = {}, timeoutMs = 15000, kind = "cbr". Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function smartFetch(targetUrl, options = {}, timeoutMs = 15000, kind = "cbr") {
      const shortUrl = targetUrl.replace(/^https?:\/\//, "").slice(0, 75);
      if (kind === "cbr") {
        return await fetchViaProxyListLogged(targetUrl, options, CBR_PROXIES, 16000, "cbr");
      } else {
        if (!moexDirectFailed) {
          const t0 = performance.now();
          try {
            addNetLog("info", "MOEX", "Прямой fetch -> " + shortUrl);
            lastRouteInfo.moex = "напрямую";
            const text = await fetchTextWithTimeout(targetUrl, options, 1500);
            const ms = Math.round(performance.now() - t0);
            addNetLog("ok", "MOEX", "Прямой ответ получен (" + ms + " мс, " + text.length + " байт)");
            return text;
          } catch (e) {
            if (isAbortError(e) || (options.signal && options.signal.aborted)) throw e;
            const ms = Math.round(performance.now() - t0);
            moexDirectFailed = true;
            addNetLog("warn", "MOEX", "Прямой fetch недоступен (" + ms + " мс), пробую JSONP...");
          }
        }
        if (!moexJsonpFailed) {
          try {
            const t0 = performance.now();
            addNetLog("info", "MOEX", "Запрос JSONP -> " + shortUrl);
            lastRouteInfo.moex = "напрямую (JSONP)";
            const text = await fetchMoexJsonp(targetUrl, options, 2000);
            const ms = Math.round(performance.now() - t0);
            addNetLog("ok", "MOEX", "Успех через JSONP (" + ms + " мс, " + text.length + " байт)");
            return text;
          } catch (e) {
            if (isAbortError(e) || (options.signal && options.signal.aborted)) throw e;
            moexJsonpFailed = true;
            addNetLog("warn", "MOEX", "JSONP недоступен (" + e.message + "), переключаюсь на HTTP-шлюз...");
          }
        }
        const httpTarget = targetUrl.replace(/^https:\/\//i, "http://");
        return await fetchViaProxyListLogged(httpTarget, options, MOEX_PROXIES, 16000, "moex");


      }
    }


    const prodCalendarCache = new Map();
    /** Функция ensureProductionCalendar: выполняет соответствующий этап клиентского дашборда.
     * Параметры: year. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    async function ensureProductionCalendar(year) {
      if (!year || prodCalendarCache.has(year)) return prodCalendarCache.get(year) || null;
      const offSet = new Set();
      try {
        const url = CAL_HOST + "/api/getdata?year=" + year + "&pre=0";
        const res = await fetchTextWithTimeout(url, {}, 5000);
        const digits = res.trim();
        if (digits.length === 365 || digits.length === 366) {
          let cur = new Date(year, 0, 1);
          for (let i = 0; i < digits.length; i++) {
            if (digits.charAt(i) === "1") {
              const iso = cur.getFullYear() + "-" + String(cur.getMonth() + 1).padStart(2, "0") + "-" + String(cur.getDate()).padStart(2, "0");
              offSet.add(iso);
            }
            cur.setDate(cur.getDate() + 1);
          }
          prodCalendarCache.set(year, offSet);
          return offSet;
        }
      } catch (e) { }
      prodCalendarCache.set(year, null);
      return null;
    }

    /** Функция preloadCalendarsForRange: выполняет соответствующий этап клиентского дашборда.

     * Параметры: fromIso, toIso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function preloadCalendarsForRange(fromIso, toIso) {
      const y1 = Number(fromIso.slice(0, 4));
      const y2 = Number(toIso.slice(0, 4));
      const years = [];
      for (let y = y1; y <= y2; y++) years.push(y);
      await Promise.all(years.map(y => ensureProductionCalendar(y)));
    }

    /** Функция isRuHolidayOrWeekend: выполняет соответствующий этап клиентского дашборда.

     * Параметры: iso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function isRuHolidayOrWeekend(iso) {
      const year = Number(iso.slice(0, 4));
      const cached = prodCalendarCache.get(year);
      if (cached) return cached.has(iso);
      const d = new Date(iso + "T00:00:00");
      if (d.getDay() === 0 || d.getDay() === 6) return true;
      return RU_FIXED_HOLIDAYS.has(iso.slice(5, 10));
    }

    /** Функция getNextWorkdayIso: выполняет соответствующий этап клиентского дашборда.

     * Параметры: iso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function getNextWorkdayIso(iso) {
      let cur = shiftIsoDays(iso, 1);
      for (let i = 0; i < 25; i++) {
        if (!isRuHolidayOrWeekend(cur)) return cur;
        cur = shiftIsoDays(cur, 1);
      }
      return cur;
    }

    /** Функция parseAnyDateToIso: выполняет соответствующий этап клиентского дашборда.

     * Параметры: rawStr. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function parseAnyDateToIso(rawStr) {
      if (!rawStr) return null;
      const s = String(rawStr).trim();
      const mRu = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
      if (mRu) return mRu.at(3) + "-" + mRu.at(2) + "-" + mRu.at(1);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
      return null;
    }
    /** Функция switchTab: выполняет соответствующий этап клиентского дашборда.
     * Параметры: tabName. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function switchTab(tabName) {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      const btn = document.getElementById("tabBtn-" + tabName);
      const panel = document.getElementById("tab-" + tabName);
      if (btn) btn.classList.add("active");
      if (panel) panel.classList.add("active");
      if (tabName === "raw") renderRawTab();
      requestAnimationFrame(() => {
        syncStickyTop();
        requestAnimationFrame(() => {
          rebuildFloatingRawHeader();
        });
      });
    }

    /** Функция fmt: выполняет соответствующий этап клиентского дашборда.

     * Параметры: value, decimals. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function fmt(value, decimals) {
      if (value === null || value === undefined || value === "" || isNaN(value)) return "—";
      return Number(value).toFixed(decimals).replace(".", ",");
    }

    /** Функция fmtAny: выполняет соответствующий этап клиентского дашборда.

     * Параметры: val. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function fmtAny(val) {
	  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return fmtRuDate(val.trim());
  }

      if (val === null || val === undefined || val === "") return "—";
      if (typeof val === "number") {
        return Number.isInteger(val) ? val.toLocaleString("ru-RU") : String(val).replace(".", ",");
      }
      return String(val);
    }

    /** Функция fmtRuDate: выполняет соответствующий этап клиентского дашборда.

     * Параметры: iso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function fmtRuDate(iso) {
      if (!iso || !iso.includes("-")) return iso || "";
      const p = iso.split("-");
      return p.at(2) + "." + p.at(1) + "." + p.at(0);
    }

    /** Функция fmtSlashDate: выполняет соответствующий этап клиентского дашборда.

     * Параметры: iso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function fmtSlashDate(iso) {
      const p = iso.split("-");
      return p.at(2) + "/" + p.at(1) + "/" + p.at(0);
    }

    /** Функция getTodayIso: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function getTodayIso() {
      const now = new Date();
      return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    }

    /** Функция shiftIsoDays: выполняет соответствующий этап клиентского дашборда.

     * Параметры: iso, deltaDays. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function shiftIsoDays(iso, deltaDays) {
      const d = new Date(iso + "T00:00:00");
      d.setDate(d.getDate() + deltaDays);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }

    /** Функция buildCalendarRange: выполняет соответствующий этап клиентского дашборда.

     * Параметры: fromIso, toIso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildCalendarRange(fromIso, toIso) {
      const list = [];
      const cur = new Date(fromIso + "T00:00:00");
      const end = new Date(toIso + "T00:00:00");
      while (cur <= end) {
        list.push(cur.getFullYear() + "-" + String(cur.getMonth() + 1).padStart(2, "0") + "-" + String(cur.getDate()).padStart(2, "0"));
        cur.setDate(cur.getDate() + 1);
      }
      return list;
    }

    /** Функция getPresetDates: выполняет соответствующий этап клиентского дашборда.

     * Параметры: preset. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function getPresetDates(preset) {
      const todayIso = getTodayIso();
      const now = new Date(todayIso + "T00:00:00");
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, "0");

      if (preset === "today") return { from: todayIso, to: todayIso };
      if (preset === "weekSat") {
        const dow = now.getDay();
        const daysSinceSat = (dow + 1) % 7;
        return { from: shiftIsoDays(todayIso, -daysSinceSat), to: todayIso };
      }
      if (preset === "curMonth") {
        const lastDay = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(2, "0");
        return { from: y + "-" + m + "-01", to: y + "-" + m + "-" + lastDay };
      }
      if (preset === "ytd") return { from: y + "-01-01", to: todayIso };
      return null;
    }

    /** Функция syncPresetHighlight: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function syncPresetHighlight() {
      const f = document.getElementById("dateFrom")?.value;
      const t = document.getElementById("dateTo")?.value;
      document.querySelectorAll("#periodPresets .preset-btn").forEach(btn => {
        const range = getPresetDates(btn.dataset.preset);
        const isMatch = range && range.from === f && range.to === t;
        btn.classList.toggle("active", Boolean(isMatch));
      });
    }

       /** Функция applyPeriodPreset: выполняет соответствующий этап клиентского дашборда.

        * Параметры: preset, silent. Логика: использует переданные значения и состояние приложения,

        * взаимодействует с DOM/данными согласно назначению функции.

        * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

       function applyPeriodPreset(preset, silent) {
      const range = getPresetDates(preset);
      if (!range) return;
      document.getElementById("dateFrom").value = range.from;
      document.getElementById("dateTo").value = range.to;
      onPeriodChange();
      if (!silent) {
        showActionToast("Выбран период: " + fmtRuDate(range.from) + " — " + fmtRuDate(range.to));
      }
    }

    /** Функция initCurrentMonthPeriod: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function initCurrentMonthPeriod() {
      if (appSettings.defaultPeriod === "last") {
        try {
          const savedPeriod = JSON.parse(localStorage.getItem("market_dashboard_last_period") || "null");
          if (savedPeriod && savedPeriod.from && savedPeriod.to) {
            document.getElementById("dateFrom").value = savedPeriod.from;
            document.getElementById("dateTo").value = savedPeriod.to;
            onPeriodChange();
            return;
          }
        } catch (e) {}
      }
      const preset = ["today", "weekSat", "curMonth"].includes(appSettings.defaultPeriod) ? appSettings.defaultPeriod : "curMonth";
      applyPeriodPreset(preset, true);
    }


    /** Функция tag: выполняет соответствующий этап клиентского дашборда.


     * Параметры: name, attrs, inner. Логика: использует переданные значения и состояние приложения,


     * взаимодействует с DOM/данными согласно назначению функции.


     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */


    function tag(name, attrs, inner) {
      const open = String.fromCharCode(60);
      const close = String.fromCharCode(62);
      const attrStr = attrs ? " " + attrs : "";
      return open + name + attrStr + close + (inner ?? "") + open + "/" + name + close;
    }

    /** Функция setBtnState: выполняет соответствующий этап клиентского дашборда.

     * Параметры: btn, state, label. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function setBtnState(btn, state, label) {
      if (!btn) return;
      if (!btn.dataset.origText) btn.dataset.origText = btn.textContent;
      btn.classList.remove("btn-loading", "btn-done", "btn-warn");
      if (state === "loading") {
        btn.classList.add("btn-loading");
        btn.innerHTML = tag("span", 'class="spinner"', "") + (label || "Загрузка...");
      } else if (state === "done") {
        btn.classList.add("btn-done");
        btn.textContent = label || "✓ Готово";
      } else if (state === "warn") {
        btn.classList.add("btn-warn");
        btn.textContent = label || "! Ошибка";
      } else {
        btn.textContent = btn.dataset.origText;
      }
    }

    /** Функция markClicked: выполняет соответствующий этап клиентского дашборда.

     * Параметры: btn. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function markClicked(btn) {
      if (!btn) return;
      btn.classList.add("btn-clicked");
      setTimeout(() => btn.classList.remove("btn-clicked"), 900);
    }

    /** Функция setBadge: выполняет соответствующий этап клиентского дашборда.

     * Параметры: id, cls, text. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function setBadge(id, cls, text) {
      const el = document.getElementById(id);
      if (el) { el.className = "status-pill " + cls; el.textContent = text; }
    }

    /** Функция setTopProgress: выполняет соответствующий этап клиентского дашборда.

     * Параметры: pct. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function setTopProgress(pct) {
      const bar = document.getElementById("topProgress");
      bar.style.width = pct + "%";
      if (pct >= 100) setTimeout(() => { bar.style.width = "0%"; }, 800);
    }

    /** Функция setFaviconState: выполняет соответствующий этап клиентского дашборда.

     * Параметры: state. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function setFaviconState(state) {
      let link = document.getElementById("appFavicon");
      if (!link) {
        link = document.createElement("link");
        link.id = "appFavicon";
        link.rel = "icon";
        link.type = "image/svg+xml";
        document.head.appendChild(link);
      }

      let c1 = "#1e3a8a", c2 = "#2563eb", slashColor = "#93c5fd", dotColor = "#34d399", badge = "", titlePrefix = "";
      if (state === "loading") {
        c1 = "#b45309"; c2 = "#f59e0b"; slashColor = "#fde68a"; dotColor = "#ffffff"; titlePrefix = "⏳ Загрузка — ";
      } else if (state === "done") {
        c1 = "#14532d"; c2 = "#16a34a"; slashColor = "#bbf7d0"; dotColor = "#6ee7b7"; titlePrefix = "✓ ";
      } else if (state === "warn") {
        c1 = "#991b1b"; c2 = "#dc2626"; slashColor = "#fecaca"; dotColor = "#ffffff"; titlePrefix = "! ";
      } else if (state === "stale") {
        badge = '<circle cx="26.5" cy="5.5" r="4.5" fill="#fbbf24" stroke="#1e3a8a" stroke-width="1.5"/>';
      }

      const ns = "http://" + "www.w3.org/2000/svg";
      const rawSvg =
        '<svg xmlns="' + ns + '" viewBox="0 0 32 32">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0%" stop-color="' + c1 + '"/>' +
        '<stop offset="100%" stop-color="' + c2 + '"/>' +
        '</linearGradient></defs>' +
        '<rect width="32" height="32" rx="9" fill="url(#g)"/>' +
        '<path d="M10 24V8h5.5a4.5 4.5 0 0 1 0 9H8M8 20.5h7" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M18 24l6-10" fill="none" stroke="' + slashColor + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<circle cx="18.5" cy="14.5" r="2" fill="' + dotColor + '"/>' +
        '<circle cx="23.5" cy="23.5" r="2" fill="' + dotColor + '"/>' +
        badge +
        '</svg>';

      link.href = "data:image/svg+xml," + encodeURIComponent(rawSvg);
      document.title = titlePrefix + "Сводка рыночных индикаторов MOEX и ЦБ РФ";
    }

    /** Функция escapeHtml: выполняет соответствующий этап клиентского дашборда.

     * Параметры: value. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function escapeHtml(value) {
      const amp = String.fromCharCode(38), lt = String.fromCharCode(60), gt = String.fromCharCode(62);
      const dq = String.fromCharCode(34), sq = String.fromCharCode(39);
      const map = {};
      map[amp] = amp + "amp;"; map[lt] = amp + "lt;"; map[gt] = amp + "gt;"; map[dq] = amp + "quot;"; map[sq] = amp + "#39;";
      return String(value ?? "").replace(/[&<>"']/g, ch => map[ch]);
    }

    /** Функция getSelectedPeriod: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function getSelectedPeriod() {
      const from = document.getElementById("dateFrom").value;
      const to = document.getElementById("dateTo").value;
      if (!from || !to) throw new Error("Укажите обе даты.");
      if (from > to) throw new Error("Начальная дата позже конечной.");
      return { from, to };
    }

    /** Функция markButtonNeedsUpdate: выполняет соответствующий этап клиентского дашборда.

     * Параметры: btnId. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function markButtonNeedsUpdate(btnId) {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.classList.remove("btn-loading", "btn-done", "btn-warn");
      btn.textContent = "Обновить";
      btn.dataset.origText = "Обновить";
    }

    let lastUpdatedTimeStr = null;

    /** Функция markDataUpdatedNow: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function markDataUpdatedNow() {
      const now = new Date();
      lastUpdatedTimeStr = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
      const sub = document.getElementById("subtitle");
      if (sub) sub.textContent = "Обновлено в " + lastUpdatedTimeStr;
    }

    /** Функция updateSourceLinksWithPeriod: выполняет соответствующий этап клиентского дашборда.

     * Параметры: fromIso, toIso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function updateSourceLinksWithPeriod(fromIso, toIso) {
      if (!fromIso || !toIso) return;
      const ruFrom = fmtRuDate(fromIso);
      const ruTo = fmtRuDate(toIso);
      const MOEX_PORTAL = PROTO + ["www", "moex", "com"].join(".");

      const setHref = (id, url) => {
        const el = document.getElementById(id);
        if (el) el.href = url;
      };

      setHref("srcLinkKeyRate", CBR_HOST + "/hd_base/KeyRate/?UniDbQuery.Posted=True&UniDbQuery.From=" + ruFrom + "&UniDbQuery.To=" + ruTo);
      setHref("srcLinkRuonia", CBR_HOST + "/hd_base/ruonia/dynamics/?UniDbQuery.Posted=True&UniDbQuery.From=" + ruFrom + "&UniDbQuery.To=" + ruTo);
      setHref("srcLinkCurrency", CBR_HOST + "/currency_base/daily/");
      setHref("srcLinkGold", CBR_HOST + "/hd_base/metall/metall_base_new/?UniDbQuery.Posted=True&UniDbQuery.From=" + ruFrom + "&UniDbQuery.To=" + ruTo + "&UniDbQuery.Gold=true&UniDbQuery.so=1");
      setHref("srcLinkRusfar", MOEX_PORTAL + "/ru/index/RUSFARCN1W/archive?from=" + fromIso + "&till=" + toIso + "&sort=TRADEDATE&order=desc");

      const moexStockBase = MOEX_PORTAL + "/ru/marketdata/#/mode=instrument&secid=";
      const moexStockTail = "&boardgroupid=57&mode_type=history&date_from=" + fromIso + "&date_till=" + toIso;

      setHref("srcLinkSBER", moexStockBase + "SBER" + moexStockTail);
      setHref("srcLinkAFLT", moexStockBase + "AFLT" + moexStockTail);
      setHref("srcLinkDOMRF", moexStockBase + "DOMRF" + moexStockTail);
      setHref("srcLinkVTBR", moexStockBase + "VTBR" + moexStockTail);
    }



    /** Функция onPeriodChange: выполняет соответствующий этап клиентского дашборда.



     * Параметры: нет. Логика: использует переданные значения и состояние приложения,



     * взаимодействует с DOM/данными согласно назначению функции.



     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */



    function onPeriodChange() {
      const f = document.getElementById("dateFrom").value;
      const t = document.getElementById("dateTo").value;
      if (f && t) {
        try { localStorage.setItem("market_dashboard_last_period", JSON.stringify({ from: f, to: t })); } catch (e) {}
        updateSourceLinksWithPeriod(f, t);
        syncRangeDisplayText();
      }
      syncPresetHighlight();


      const sub = document.getElementById("subtitle");
      if (moexRows.length > 0 || cbrRows.length > 0) {
        if (moexRows.length > 0) markButtonNeedsUpdate("btnSecMoex");
        if (cbrRows.length > 0) markButtonNeedsUpdate("btnSecCbr");
        markButtonNeedsUpdate("btnAll");
        setFaviconState("stale");
        if (sub && lastUpdatedTimeStr) {
          sub.textContent = "Обновлено в " + lastUpdatedTimeStr + " • период изменён";
        }
      } else if (sub) {
        sub.textContent = "Нажмите «Загрузить всё» для получения данных";
      }
    }


    const activeLoads = { moex: null, cbr: null };
    let allLoadActive = false;
    /** Функция abortLoad: выполняет соответствующий этап клиентского дашборда.
     * Параметры: kind. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function abortLoad(kind) {
const controller = activeLoads[kind];
if (controller && !controller.signal.aborted) controller.abort();
}
/** Функция abortAllLoads: выполняет соответствующий этап клиентского дашборда.
 * Параметры: нет. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function abortAllLoads() { abortLoad("moex"); abortLoad("cbr"); }
    /** Функция fetchAllPagesMoex: выполняет соответствующий этап клиентского дашборда.
     * Параметры: path, query, signal. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    async function fetchAllPagesMoex(path, query, signal) {
      let start = 0;
      const out = [];
      while (true) {
        if (signal && signal.aborted) throw new Error("Отменено");
        const url = MOEX_HOST + path + "?" + query + "&start=" + start + "&iss.meta=off";
        const text = await smartFetch(url, { signal }, 15000, "moex");
        const json = JSON.parse(text);
        const block = json && json.history;
        if (!block || !block.columns || !block.data) throw new Error("Нет блока history");
        const cols = block.columns;
        const data = block.data;
        if (!data.length) break;
        data.forEach(arr => {
          const row = {};
          cols.forEach((c, i) => row[c] = arr.at(i));
          out.push(row);
        });
        if (data.length < 100) break;
        start += data.length;
      }
      return out;
    }

    /** Функция loadMoex: выполняет соответствующий этап клиентского дашборда.

     * Параметры: triggerBtn. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function loadMoex(triggerBtn) {
      if (activeLoads.moex) { abortLoad("moex"); return false; }
      const tbody = document.getElementById("moexBody");
      const prog = document.getElementById("moexProg");
      let from, to;
      try { ({ from, to } = getSelectedPeriod()); }
      catch (e) { setBtnState(triggerBtn, "warn", "! Даты"); addNetLog("warn", "MOEX", e.message); return false; }


      const controller = new AbortController();
      activeLoads.moex = controller;
      const signal = controller.signal;
      setBtnState(triggerBtn, "loading", "Остановить");
      setBadge("moexBadge", "run", "Загрузка...");
      setFaviconState("loading");
      prog.classList.add("active");
      tbody.innerHTML = tag("tr", "", tag("td", 'colspan="6" class="empty-msg"', "Загрузка с MOEX..."));

      const safeFrom = shiftIsoDays(from, -6);
      const queryTo = to > getTodayIso() ? getTodayIso() : to;
      const stockMap = new Map();
      const indexMap = new Map();
      const log = [];
      const q = "from=" + safeFrom + "&till=" + queryTo;

      try {
        await preloadCalendarsForRange(safeFrom, queryTo);
        const stocks = await Promise.all(TICKERS.map(({ sec }) =>
          fetchAllPagesMoex("/iss/history/engines/stock/markets/shares/boards/TQBR/securities/" + sec + ".json", q, signal)
            .then(list => ({ sec, list }))
        ));

        let cn1w = [];
        try {
          cn1w = await fetchAllPagesMoex("/iss/history/engines/stock/markets/index/securities/RUSFARCN1W.json", q, signal);
        } catch (e) { log.push("RUSFARCN1W недоступен"); }

        let maxTradeDt = null;
        stocks.forEach(({ sec, list }) => {
          rawStore[sec].byDate.clear();
          rawStore[sec].source = "MOEX TQBR (" + lastRouteInfo.moex + ")";
          log.push(sec + " — " + list.filter(it => it.TRADEDATE >= from).length);
          list.forEach(it => {
            if (!stockMap.has(it.TRADEDATE)) stockMap.set(it.TRADEDATE, {});
            const price = it.WAPRICE ?? it.CLOSE;
            if (price != null) {
              stockMap.get(it.TRADEDATE)[sec] = price;
              if (!maxTradeDt || it.TRADEDATE > maxTradeDt) maxTradeDt = it.TRADEDATE;
            }
            rawStore[sec].byDate.set(it.TRADEDATE, {
              tradeDate: it.TRADEDATE, effectiveDate: it.TRADEDATE,
              rawVal: price, fields: { ...it }
            });
          });
        });

        rawStore.RUSFARCN1W.byDate.clear();
        rawStore.RUSFARCN1W.source = "MOEX Index (" + lastRouteInfo.moex + ")";
        cn1w.forEach(it => {
          if (!indexMap.has(it.TRADEDATE)) indexMap.set(it.TRADEDATE, {});
          if (it.CLOSE != null) {
            indexMap.get(it.TRADEDATE).RUSFARCN1W = it.CLOSE;
            if (!maxTradeDt || it.TRADEDATE > maxTradeDt) maxTradeDt = it.TRADEDATE;
          }
          rawStore.RUSFARCN1W.byDate.set(it.TRADEDATE, {
            tradeDate: it.TRADEDATE, effectiveDate: shiftIsoDays(it.TRADEDATE, 1),
            rawVal: it.CLOSE, fields: { ...it }
          });
        });

        let maxStockTradeDt = null;
        for (const dt of stockMap.keys()) {
          if (!maxStockTradeDt || dt > maxStockTradeDt) maxStockTradeDt = dt;
        }
        let maxIndexEffectiveDt = null;
        for (const dt of indexMap.keys()) {
          const eff = shiftIsoDays(dt, 1);
          if (!maxIndexEffectiveDt || eff > maxIndexEffectiveDt) maxIndexEffectiveDt = eff;
        }

        const latestKnownDt = [maxStockTradeDt, maxIndexEffectiveDt, queryTo].filter(Boolean).sort().pop() || queryTo;
        const tableEndDt = latestKnownDt > to ? to : latestKnownDt;

        const allDays = buildCalendarRange(safeFrom, tableEndDt);
        const lastKnown = { SBER: null, AFLT: null, DOMRF: null, VTBR: null, RUSFARCN1W: null };
        const series = [];
        for (const dt of allDays) {
          const sameDayStocks = stockMap.get(dt);
          if (sameDayStocks) {
            for (const { sec } of TICKERS) if (sameDayStocks[sec] != null) lastKnown[sec] = sameDayStocks[sec];
          }
          const prevDayIndex = indexMap.get(shiftIsoDays(dt, -1));
          if (prevDayIndex && prevDayIndex.RUSFARCN1W != null) lastKnown.RUSFARCN1W = prevDayIndex.RUSFARCN1W;

          if (dt >= from && dt <= tableEndDt) {
            series.push({
              date: dt,
              isOffDay: isRuHolidayOrWeekend(dt),
              SBER: lastKnown.SBER,
              AFLT: lastKnown.AFLT,
              DOMRF: lastKnown.DOMRF,
              VTBR: lastKnown.VTBR,
              RUSFARCN1W: lastKnown.RUSFARCN1W
            });
          }
        }


        moexRows = series;
        const lastFilled = findLastPublishedItem(moexRows, "SBER") || findLastPublishedItem(moexRows, "RUSFARCN1W");
        lastMoexTradeDate = lastFilled ? lastFilled.date : null;
        renderMoex();
        renderLastDealSummary(true);
        if (document.getElementById("tab-raw").classList.contains("active")) renderRawTab();
                setBtnState(triggerBtn, "done", "✓ Загружено");
        setBadge("moexBadge", "ok", "По " + fmtRuDate(lastMoexTradeDate || tableEndDt));
        if (!activeLoads.cbr) setFaviconState("done");
		markDataUpdatedNow();
        if (!allLoadActive) showActionToast("MOEX: данные загружены");

        const routeLabel = lastRouteInfo.moex === "напрямую" ? "прямое подключение" : "резервный шлюз (" + lastRouteInfo.moex + ")";
        addNetLog("ok", "MOEX", "Итог загрузки (" + routeLabel + "): торговых дней — " + log.join(", "));
        return true;
      } catch (e) {
        if (isAbortError(e) || signal.aborted) {
          setBtnState(triggerBtn, "idle", "Загрузить");
          setBadge("moexBadge", "", "Стоп");
          if (!activeLoads.cbr) setFaviconState("idle");
          addNetLog("warn", "MOEX", "Загрузка остановлена пользователем");
          if (!allLoadActive) showActionToast("MOEX: загрузка остановлена");
        } else {
          tbody.innerHTML = tag("tr", "", tag("td", 'colspan="6" class="empty-msg"', "Ошибка: " + escapeHtml(e.message)));
          setBtnState(triggerBtn, "warn", "! Ошибка");
          setBadge("moexBadge", "err", "Ошибка");
          setFaviconState("warn");
          addNetLog("err", "MOEX", "Сбой загрузки: " + e.message);
          if (!allLoadActive) showActionToast("Ошибка MOEX: " + e.message);
        }
        return false;
      }

finally {
        if (activeLoads.moex === controller) activeLoads.moex = null;
        prog.classList.remove("active");
      }
    }
    /** Функция fetchCbrCurrenciesXmlDynamic: выполняет соответствующий этап клиентского дашборда.
     * Параметры: safeFromIso, effectiveToIso, signal. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    async function fetchCbrCurrenciesXmlDynamic(safeFromIso, effectiveToIso, signal) {
      const result = new Map();
      const errors = [];
      for (const c of CURRENCIES) rawStore[c.key].byDate.clear();

      await Promise.all(CURRENCIES.map(async cfg => {
        const target = new URL(CBR_HOST + "/scripts/XML_dynamic.asp");
        target.searchParams.set("date_req1", fmtSlashDate(safeFromIso));
        target.searchParams.set("date_req2", fmtSlashDate(effectiveToIso));
        target.searchParams.set("VAL_NM_RQ", cfg.valuteId);
        try {
          const xml = await smartFetch(target.toString(), { signal }, 15000, "cbr");
          const doc = new DOMParser().parseFromString(xml, "text/xml");
          for (const rec of doc.getElementsByTagName("Record")) {
            const m = (rec.getAttribute("Date") || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
            const nom = parseFloat(((rec.getElementsByTagName("Nominal").item(0) || {}).textContent || "1").replace(",", "."));
            const val = parseFloat(((rec.getElementsByTagName("Value").item(0) || {}).textContent || "").replace(",", "."));
            const unitRate = parseFloat(((rec.getElementsByTagName("VunitRate").item(0) || {}).textContent || "").replace(",", "."));
            if (m && !isNaN(val)) {
              const iso = m.at(3) + "-" + m.at(2) + "-" + m.at(1);
              const rate = !isNaN(unitRate) ? unitRate : (val / (nom || 1));
              if (!result.has(iso)) result.set(iso, {});
              result.get(iso)[cfg.key] = rate;
              rawStore[cfg.key].byDate.set(iso, {
                tradeDate: iso, effectiveDate: iso, rawVal: rate,
                fields: { Date: iso, Nominal: nom, Value: val, VunitRate: rate }
              });
            }
          }
        } catch (e) {
          if (isAbortError(e)) throw e;
          errors.push(cfg.code + ": " + e.message);
        }
      }));
      return { map: result, count: result.size, errors };
    }

    /** Функция fetchCbrGold: выполняет соответствующий этап клиентского дашборда.

     * Параметры: safeFromIso, effectiveToIso, signal. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function fetchCbrGold(safeFromIso, effectiveToIso, signal) {
      const result = new Map();
      rawStore.gold.byDate.clear();
      const target = new URL(CBR_HOST + "/scripts/XML_metall.asp");
      target.searchParams.set("date_req1", fmtSlashDate(safeFromIso));
      target.searchParams.set("date_req2", fmtSlashDate(effectiveToIso));
      const xml = await smartFetch(target.toString(), { signal }, 12000, "cbr");
      const doc = new DOMParser().parseFromString(xml, "text/xml");
      for (const rec of doc.getElementsByTagName("Record")) {
        if (rec.getAttribute("Code") !== "1") continue;
        const m = (rec.getAttribute("Date") || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
        const buy = parseFloat(((rec.getElementsByTagName("Buy").item(0) || {}).textContent || "").replace(",", "."));
        const sell = parseFloat(((rec.getElementsByTagName("Sell").item(0) || {}).textContent || "").replace(",", "."));
        if (m && !isNaN(buy)) {
          const iso = m.at(3) + "-" + m.at(2) + "-" + m.at(1);
          result.set(iso, buy);
          rawStore.gold.byDate.set(iso, {
            tradeDate: iso, effectiveDate: iso, rawVal: buy,
            fields: { Date: iso, Code: "Золото (Au)", Buy: buy, Sell: isNaN(sell) ? null : sell }
          });
        }
      }
      return { map: result, count: result.size };
    }

    /** Функция buildRuoniaEffectiveMap: выполняет соответствующий этап клиентского дашборда.

     * Параметры: ruoniaList, allDays. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildRuoniaEffectiveMap(ruoniaList, allDays) {
      const effectiveByTradeDate = ruoniaList.map((item, idx) => {
        const pubIso = parseAnyDateToIso(item.raw && (item.raw.DateUpdate || item.raw.ruoniaPubDate));
        const nextRecordIso = ruoniaList[idx + 1] ? ruoniaList[idx + 1].rateDate : null;
        const nextWorkday = pubIso || nextRecordIso || getNextWorkdayIso(item.rateDate);
        const effectiveFrom = shiftIsoDays(nextWorkday, 1);
        return { rateDate: item.rateDate, effectiveFrom, rate: item.rate, raw: item.raw };
      });
      effectiveByTradeDate.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
      rawStore.ruonia.byDate.clear();
      for (const entry of effectiveByTradeDate) {
        rawStore.ruonia.byDate.set(entry.rateDate, {
          tradeDate: entry.rateDate, effectiveDate: entry.effectiveFrom,
          rawVal: entry.rate, fields: entry.raw
        });
      }
      const map = new Map();
      for (const dt of allDays) {
        let activeRate = null;
        for (const entry of effectiveByTradeDate) {
          if (entry.effectiveFrom <= dt) activeRate = entry.rate;
          else break;
        }
        map.set(dt, activeRate);
      }
      return map;
    }

        /** Функция fetchCbrRuonia: выполняет соответствующий этап клиентского дашборда.

         * Параметры: safeFromIso, effectiveToIso, signal. Логика: использует переданные значения и состояние приложения,

         * взаимодействует с DOM/данными согласно назначению функции.

         * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

        async function fetchCbrRuonia(safeFromIso, effectiveToIso, signal) {
      try {
        const htmlTarget = new URL(CBR_HOST + "/hd_base/ruonia/dynamics/");
        htmlTarget.searchParams.set("UniDbQuery.Posted", "True");
        htmlTarget.searchParams.set("UniDbQuery.From", fmtRuDate(safeFromIso));
        htmlTarget.searchParams.set("UniDbQuery.To", fmtRuDate(effectiveToIso));
        const html = await smartFetch(htmlTarget.toString(), { signal }, 12000, "cbr");
        const doc = new DOMParser().parseFromString(html, "text/html");
        const list = [];
        for (const tr of doc.querySelectorAll("table.data tr")) {
          const cells = tr.querySelectorAll("td");
          if (cells.length >= 2) {
            const dtText = cells.item(0).textContent.trim();
            const rateText = cells.item(1).textContent.trim().replace(/\s/g, "").replace(",", ".");
            const m = dtText.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
            const rate = parseFloat(rateText);
            if (m && !isNaN(rate)) {
              const iso = m.at(3) + "-" + m.at(2) + "-" + m.at(1);
              const rawObj = {};
              cells.forEach((td, idx) => {
                const colMeta = RUONIA_HTML_COLUMNS[idx];
                if (colMeta) rawObj[colMeta.key] = td.textContent.trim();
              });
              list.push({ rateDate: iso, rate, raw: rawObj });
            }
          }
        }
        if (list.length > 0) {
          list.sort((a, b) => a.rateDate.localeCompare(b.rateDate));
          return { list, count: list.length };
        }
      } catch (e) { if (isAbortError(e)) throw e; }

      const xmlTarget = new URL(CBR_HOST + "/scripts/XML_ruonia.asp");
      xmlTarget.searchParams.set("date_req1", fmtSlashDate(safeFromIso));
      xmlTarget.searchParams.set("date_req2", fmtSlashDate(effectiveToIso));
      const xml = await smartFetch(xmlTarget.toString(), { signal }, 12000, "cbr");
      const doc = new DOMParser().parseFromString(xml, "text/xml");
      const list = [];
      for (const rec of doc.getElementsByTagName("Record")) {
        const m = (rec.getAttribute("Date") || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
        const ruoNode = rec.getElementsByTagName("ruo").item(0);
        if (m && ruoNode) {
          const iso = m.at(3) + "-" + m.at(2) + "-" + m.at(1);
          const rate = parseFloat(ruoNode.textContent.replace(",", "."));
          const rawObj = { Date: iso };
          for (const child of rec.children) rawObj[child.tagName] = child.textContent.trim();
          if (!isNaN(rate)) list.push({ rateDate: iso, rate, raw: rawObj });
        }
      }
      for (const ro of doc.getElementsByTagName("ro")) {
        const d0 = (ro.getElementsByTagName("D0").item(0) || {}).textContent || "";
        const ruo = (ro.getElementsByTagName("ruo").item(0) || {}).textContent || "";
        const iso = d0.trim().slice(0, 10);
        const rate = parseFloat(ruo.replace(",", "."));
        const rawObj = {};
        for (const child of ro.children) rawObj[child.tagName] = child.textContent.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && !isNaN(rate)) list.push({ rateDate: iso, rate, raw: rawObj });
      }
      list.sort((a, b) => a.rateDate.localeCompare(b.rateDate));
      return { list, count: list.length };
    }

    /** Функция fetchCbrKeyRates: выполняет соответствующий этап клиентского дашборда.

     * Параметры: fromIso, toIso, signal. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function fetchCbrKeyRates(fromIso, toIso, signal) {
      rawStore.keyRate.byDate.clear();
      try {
        const htmlTarget = new URL(CBR_HOST + "/hd_base/KeyRate/");
        htmlTarget.searchParams.set("UniDbQuery.Posted", "True");
        htmlTarget.searchParams.set("UniDbQuery.From", fmtRuDate(fromIso));
        htmlTarget.searchParams.set("UniDbQuery.To", fmtRuDate(toIso));
        const html = await smartFetch(htmlTarget.toString(), { signal }, 12000, "cbr");
        const doc = new DOMParser().parseFromString(html, "text/html");
        const rows = [];
        for (const tr of doc.querySelectorAll("table.data tr")) {
          const cells = tr.querySelectorAll("td");
          if (cells.length >= 2) {
            const dtText = cells.item(0).textContent.trim();
            const rateText = cells.item(1).textContent.trim().replace(/\s/g, "").replace(",", ".");
            const m = dtText.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
            const rate = parseFloat(rateText);
            if (m && !isNaN(rate)) {
              const iso = m.at(3) + "-" + m.at(2) + "-" + m.at(1);
              rows.push({ dt: iso, rate });
              rawStore.keyRate.byDate.set(iso, {
                tradeDate: iso, effectiveDate: iso, rawVal: rate,
                fields: { EffectiveDate: iso, KeyRate: rate }
              });
            }
          }
        }
        if (rows.length > 0) return rows.sort((a, b) => a.dt.localeCompare(b.dt));
      } catch (e) { if (isAbortError(e)) throw e; }

      const xmlTarget = new URL(CBR_HOST + "/scripts/XML_key_rate.asp");
      xmlTarget.searchParams.set("date_req1", fmtSlashDate(fromIso));
      xmlTarget.searchParams.set("date_req2", fmtSlashDate(toIso));
      const xml = await smartFetch(xmlTarget.toString(), { signal }, 12000, "cbr");
      const doc = new DOMParser().parseFromString(xml, "text/xml");
      const rows = [];
      for (const node of [...doc.getElementsByTagName("Record"), ...doc.getElementsByTagName("KeyRate")]) {
        const dateText = node.getAttribute("Date") || (node.getElementsByTagName("Date").item(0) || {}).textContent || "";
        const rateText = node.getAttribute("Rate") || (node.getElementsByTagName("Rate").item(0) || {}).textContent || "";
        const m = dateText.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
        if (m) {
          const iso = m.at(3) + "-" + m.at(2) + "-" + m.at(1);
          const rate = parseFloat(rateText.replace(",", "."));
          if (!isNaN(rate)) {
            rows.push({ dt: iso, rate });
            rawStore.keyRate.byDate.set(iso, {
              tradeDate: iso, effectiveDate: iso, rawVal: rate,
              fields: { EffectiveDate: iso, KeyRate: rate }
            });
          }
        }
      }
      return rows.sort((a, b) => a.dt.localeCompare(b.dt));
    }

    /** Функция loadCbr: выполняет соответствующий этап клиентского дашборда.

     * Параметры: triggerBtn. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function loadCbr(triggerBtn) {
      if (activeLoads.cbr) { abortLoad("cbr"); return false; }
      const tbody = document.getElementById("cbrBody");
      const prog = document.getElementById("cbrProg");
      let from, to;
      try { ({ from, to } = getSelectedPeriod()); }
      catch (e) { setBtnState(triggerBtn, "warn", "! Даты"); addNetLog("warn", "CBR", e.message); return false; }

const controller = new AbortController();
activeLoads.cbr = controller;
const signal = controller.signal;
setBtnState(triggerBtn, "loading", "Остановить");
setBadge("cbrBadge", "run", "Загрузка...");
setFaviconState("loading");
prog.classList.add("active");
tbody.innerHTML = tag("tr", "", tag("td", 'colspan="9" class="empty-msg"', "Загрузка данных Банка России..."));
const safeFrom = shiftIsoDays(from, -14);
const queryTo = to > shiftIsoDays(getTodayIso(), 1) ? shiftIsoDays(getTodayIso(), 1) : to;
const ruoniaQueryTo = shiftIsoDays(queryTo, 7);
try {
await preloadCalendarsForRange(safeFrom, ruoniaQueryTo);
const keyRateFrom = shiftIsoDays(safeFrom, -365);
const [curRes, goldRes, ruoRes, keyRateRes] = await Promise.all([
fetchCbrCurrenciesXmlDynamic(safeFrom, queryTo, signal),
fetchCbrGold(safeFrom, queryTo, signal),
fetchCbrRuonia(safeFrom, ruoniaQueryTo, signal),
fetchCbrKeyRates(keyRateFrom, queryTo, signal)
]);
const dynamicKeyRates = keyRateRes || [];
const keyRateMap = new Map(dynamicKeyRates.map(item => [item.dt, item.rate]));
const keyRateLookup = dt => {
if (keyRateMap.has(dt)) return keyRateMap.get(dt);
let found = null;
for (const item of dynamicKeyRates) if (item.dt <= dt) found = item.rate;
return found;
};
const maxCurDate = Array.from(curRes.map.keys()).sort().pop() || null;
const maxGoldDate = Array.from(goldRes.map.keys()).sort().pop() || null;
const ruoniaEffDates = ruoRes.list.map((item, idx) => {
const pubIso = parseAnyDateToIso(item.raw && (item.raw.DateUpdate || item.raw.ruoniaPubDate));
const nextRecordIso = ruoRes.list[idx + 1] ? ruoRes.list[idx + 1].rateDate : null;
const nextWorkday = pubIso || nextRecordIso || getNextWorkdayIso(item.rateDate);
return shiftIsoDays(nextWorkday, 1);
}).sort();
const maxRuoniaEffDate = ruoniaEffDates.length ? ruoniaEffDates.at(-1) : null;
const todayCap = to > getTodayIso() ? getTodayIso() : to;
const maxDataDt = [maxCurDate, maxGoldDate, maxRuoniaEffDate, todayCap].filter(Boolean).sort().pop() || todayCap;
const tableEndDt = maxDataDt > to ? to : maxDataDt;
const allDays = buildCalendarRange(safeFrom, tableEndDt);
const ruoniaEffectiveMap = buildRuoniaEffectiveMap(ruoRes.list, allDays);
const lastCur = { USD: null, EUR: null, GBP: null, CNY: null, JPY: null };
let lastGold = null;
const series = [];
for (const dt of allDays) {
const dayCur = curRes.map.get(dt);
if (dayCur) {
for (const k of Object.keys(lastCur)) if (dayCur[k] != null) lastCur[k] = dayCur[k];
}
if (goldRes.map.has(dt) && goldRes.map.get(dt) != null) lastGold = goldRes.map.get(dt);
if (dt >= from && dt <= tableEndDt) {
series.push({
date: dt,
isOffDay: isRuHolidayOrWeekend(dt),
keyRate: dynamicKeyRates.length ? keyRateLookup(dt) : null,
ruonia: ruoniaEffectiveMap.get(dt) ?? null,
USD: lastCur.USD,
EUR: lastCur.EUR,
GBP: lastCur.GBP,
CNY: lastCur.CNY,
JPY: lastCur.JPY,
gold: lastGold
});
}
}

cbrRows = series;
renderCbr();
renderLastDealSummary(true);
if (document.getElementById("tab-raw").classList.contains("active")) renderRawTab();
        setBtnState(triggerBtn, "done", "✓ Загружено");
        setBadge("cbrBadge", "ok", "По " + fmtRuDate(tableEndDt));
        if (!activeLoads.moex) setFaviconState("done");
		markDataUpdatedNow();
        if (!allLoadActive) {
          if (curRes.errors.length) showActionToast("ЦБ РФ загружен с предупреждениями (" + curRes.errors.length + ")");
          else showActionToast("ЦБ РФ: данные загружены");
        }
        const errLog = curRes.errors.length ? " | Предупреждения: " + curRes.errors.join("; ") : "";
        const krText = dynamicKeyRates.length ? ("записей за период — " + dynamicKeyRates.length) : "данные не получены";
        addNetLog("ok", "CBR", "Итог загрузки: валюты — " + curRes.count + ", золото — " + goldRes.count + ", RUONIA — " + ruoRes.count + ", ключевая ставка (" + krText + ")" + errLog);
        return true;
      } catch (e) {
        if (isAbortError(e) || signal.aborted) {
          setBtnState(triggerBtn, "idle", "Загрузить");
          setBadge("cbrBadge", "", "Стоп");
          if (!activeLoads.moex) setFaviconState("idle");
          addNetLog("warn", "CBR", "Загрузка остановлена пользователем");
          if (!allLoadActive) showActionToast("ЦБ РФ: загрузка остановлена");
        } else {
          tbody.innerHTML = tag("tr", "", tag("td", 'colspan="9" class="empty-msg"', "Ошибка: " + escapeHtml(e.message)));
          setBtnState(triggerBtn, "warn", "! Ошибка");
          setBadge("cbrBadge", "err", "Ошибка");
          setFaviconState("warn");
          addNetLog("err", "CBR", "Сбой загрузки: " + e.message);
          if (!allLoadActive) showActionToast("Ошибка ЦБ РФ: " + e.message);
        }
        return false;
      }


        
finally {
if (activeLoads.cbr === controller) activeLoads.cbr = null;
prog.classList.remove("active");
}
}
    /** Функция findLastPublishedItem: выполняет соответствующий этап клиентского дашборда.
     * Параметры: rows, field. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function findLastPublishedItem(rows, field) {
      for (let i = rows.length - 1; i >= 0; i--) if (rows.at(i)[field] != null) return rows.at(i);
      return null;
    }

    const RU_DAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

    /** Функция formatDateColHtml: выполняет соответствующий этап клиентского дашборда.

     * Параметры: iso, todayIso. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function formatDateColHtml(iso, todayIso) {
      const base = escapeHtml(fmtRuDate(iso));
      const d = new Date(iso + "T00:00:00");
      const dow = isNaN(d.getTime()) ? "" : RU_DAYS_SHORT[d.getDay()];
      if (iso === todayIso) {
        return base + (dow ? ' <span class="dow-tag">' + dow + '</span>' : '') + ' <span class="today-tag">&bull; сегодня</span>';
      }
      return base + (dow ? ' <span class="dow-tag">' + dow + '</span>' : '');
    }

    /** Функция fmtCellTd: выполняет соответствующий этап клиентского дашборда.

     * Параметры: formattedStr, extraClass = "". Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function fmtCellTd(formattedStr, extraClass = "") {
      const isDash = formattedStr === "—";
      const cls = [extraClass, isDash ? "empty-dash" : ""].filter(Boolean).join(" ");
      return tag("td", cls ? 'class="' + cls + '"' : "", formattedStr);
    }

    /** Функция renderMoex: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function renderMoex() {
      const tbody = document.getElementById("moexBody");
      if (!moexRows.length) {
        tbody.innerHTML = tag("tr", "", tag("td", 'colspan="6" class="empty-msg"', "Нет данных"));
        return;
      }
      const todayIso = getTodayIso();
      const list = [...moexRows].sort((a, b) => sortDateAsc ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
      tbody.innerHTML = list.map(r => {
        const trCls = [r.isOffDay ? "row-off" : "", r.date === todayIso ? "row-today" : ""].filter(Boolean).join(" ");
        const cells = [
          tag("td", 'class="date"', formatDateColHtml(r.date, todayIso)),
          fmtCellTd(fmt(r.SBER, 3)),
          fmtCellTd(fmt(r.AFLT, 3)),
          fmtCellTd(fmt(r.DOMRF, 3)),
          fmtCellTd(fmt(r.VTBR, 3)),
          fmtCellTd(fmt(r.RUSFARCN1W, 2))
        ].join("");
        return tag("tr", trCls ? 'class="' + trCls + '"' : "", cells);
      }).join("");
      requestAnimationFrame(rebuildFloatingRawHeader);
    }

    /** Функция renderCbr: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function renderCbr() {
      const tbody = document.getElementById("cbrBody");
      if (!cbrRows.length) {
        tbody.innerHTML = tag("tr", "", tag("td", 'colspan="9" class="empty-msg"', "Нет данных"));
        return;
      }
      const todayIso = getTodayIso();
      const list = [...cbrRows].sort((a, b) => sortDateAsc ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
      tbody.innerHTML = list.map(r => {
        const trCls = [r.isOffDay ? "row-off" : "", r.date === todayIso ? "row-today" : ""].filter(Boolean).join(" ");
        const cells = [
          tag("td", 'class="date"', formatDateColHtml(r.date, todayIso)),
          fmtCellTd(fmt(r.keyRate, 2)),
          fmtCellTd(fmt(r.ruonia, 2)),
          fmtCellTd(fmt(r.USD, 4)),
          fmtCellTd(fmt(r.EUR, 4)),
          fmtCellTd(fmt(r.GBP, 4)),
          fmtCellTd(fmt(r.CNY, 4)),
          fmtCellTd(fmt(r.JPY, 6)),
          fmtCellTd(fmt(r.gold, 2))
        ].join("");
        return tag("tr", trCls ? 'class="' + trCls + '"' : "", cells);
      }).join("");
      requestAnimationFrame(rebuildFloatingRawHeader);
    }


    /** Функция buildCombinedRow: выполняет соответствующий этап клиентского дашборда.


     * Параметры: dt, moexItem, cbrItem. Логика: использует переданные значения и состояние приложения,


     * взаимодействует с DOM/данными согласно назначению функции.


     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */


    function buildCombinedRow(dt, moexItem, cbrItem) {
      return {
        date: dt,
        keyRate: cbrItem ? cbrItem.keyRate : null,
        ruonia: cbrItem ? cbrItem.ruonia : null,
        RUSFARCN1W: moexItem ? moexItem.RUSFARCN1W : null,
        USD: cbrItem ? cbrItem.USD : null, EUR: cbrItem ? cbrItem.EUR : null,
        GBP: cbrItem ? cbrItem.GBP : null, CNY: cbrItem ? cbrItem.CNY : null,
        JPY: cbrItem ? cbrItem.JPY : null, gold: cbrItem ? cbrItem.gold : null,
        SBER: moexItem ? moexItem.SBER : null, AFLT: moexItem ? moexItem.AFLT : null,
        DOMRF: moexItem ? moexItem.DOMRF : null, VTBR: moexItem ? moexItem.VTBR : null
      };
    }

    /** Функция lastValOnOrBefore: выполняет соответствующий этап клиентского дашборда.

     * Параметры: rows, dt, field. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function lastValOnOrBefore(rows, dt, field) {
      let val = null;
      for (const r of rows) {
        if (r.date <= dt && r[field] != null) val = r[field];
      }
      return val;
    }

    /** Функция buildSummaryRow: выполняет соответствующий этап клиентского дашборда.

     * Параметры: dt. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildSummaryRow(dt) {
      const cbrRow = cbrRows.find(r => r.date === dt) || null;
      const moexRow = moexRows.find(r => r.date === dt) || null;
      return {
        date: dt,
        keyRate:    cbrRow  ? cbrRow.keyRate     : null,
        ruonia:     cbrRow  ? cbrRow.ruonia      : null,
        RUSFARCN1W: moexRow ? moexRow.RUSFARCN1W : null,
        USD:        cbrRow  ? cbrRow.USD         : null,
        EUR:        cbrRow  ? cbrRow.EUR         : null,
        GBP:        cbrRow  ? cbrRow.GBP         : null,
        CNY:        cbrRow  ? cbrRow.CNY         : null,
        JPY:        cbrRow  ? cbrRow.JPY         : null,
        gold:       cbrRow  ? cbrRow.gold        : null,
        SBER:       moexRow ? moexRow.SBER       : null,
        AFLT:       moexRow ? moexRow.AFLT       : null,
        DOMRF:      moexRow ? moexRow.DOMRF      : null,
        VTBR:       moexRow ? moexRow.VTBR       : null
      };
    }

    /** Функция getIndicatorSeriesUpTo: выполняет соответствующий этап клиентского дашборда.

     * Параметры: field, sourceRows, targetDt. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function getIndicatorSeriesUpTo(field, sourceRows, targetDt) {
      const pts = [];
      for (const r of sourceRows) {
        if (r.date <= targetDt && r[field] != null && !isNaN(r[field])) {
          pts.push({ date: r.date, val: Number(r[field]) });
        }
      }
      return pts;
    }

    /** Функция buildDeltaHtml: выполняет соответствующий этап клиентского дашборда.

     * Параметры: pts, decimals, isRate. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildDeltaHtml(pts, decimals, isRate) {
      if (!appSettings.showDelta || pts.length < 2) return "";
      const cur = pts.at(-1).val;
      const prev = pts.at(-2).val;
      const diff = cur - prev;
      if (Math.abs(diff) < 1e-9) {
        return tag("div", 'class="tile-delta flat"', "= без изм.");
      }
      const arrow = diff > 0 ? "▲ " : "▼ ";
      const sign = diff > 0 ? "+" : "";
      const cls = diff > 0 ? "up" : "down";
      if (isRate) {
        const diffText = arrow + sign + diff.toFixed(decimals).replace(".", ",") + " п.п.";
        return tag("div", 'class="tile-delta ' + cls + '"', diffText);
      } else {
        const pct = prev !== 0 ? ((diff / prev) * 100) : 0;
        const pctSign = pct > 0 ? "+" : "";
        const diffText = arrow + sign + diff.toFixed(decimals).replace(".", ",") + " ₽ (" + pctSign + pct.toFixed(2).replace(".", ",") + "%)";
        return tag("div", 'class="tile-delta ' + cls + '"', diffText);
      }
    }

    /** Функция onSparklineMove: выполняет соответствующий этап клиентского дашборда.

     * Параметры: e, svgEl. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function onSparklineMove(e, svgEl) {
      if (!appSettings.sparklineTooltip) return;
      const wrap = svgEl.closest(".spark-wrap");
      const tip = wrap ? wrap.querySelector(".spark-hover-tip") : null;
      const dot = svgEl.querySelector(".spark-hover-dot");
      if (!tip || !dot) return;

      let pts = [];
      try { pts = JSON.parse(svgEl.dataset.pts || "[]"); } catch (err) {}
      if (!pts.length) return;

      const rect = svgEl.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / (rect.width || 1)));
      const idx = Math.round(ratio * (pts.length - 1));
      const p = pts[idx];
      if (!p) return;

      dot.setAttribute("cx", p.x);
      dot.setAttribute("cy", p.y);
      dot.style.display = "";
      tip.textContent = p.d + " — " + p.v;
      tip.classList.add("visible");

      const ptRatio = Number(p.x) / 130;
      const pointPx = ptRatio * rect.width;
      const tipW = tip.offsetWidth || 110;
      const clampedLeft = Math.max(tipW / 2 + 2, Math.min(rect.width - tipW / 2 - 2, pointPx));
      tip.style.left = clampedLeft + "px";
      const arrowOffset = Math.max(10, Math.min(tipW - 10, (tipW / 2) + (pointPx - clampedLeft)));
      tip.style.setProperty("--arrow-x", arrowOffset + "px");

    }

    /** Функция onSparklineLeave: выполняет соответствующий этап клиентского дашборда.

     * Параметры: svgEl. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function onSparklineLeave(svgEl) {
      const wrap = svgEl.closest(".spark-wrap");
      const tip = wrap ? wrap.querySelector(".spark-hover-tip") : null;
      const dot = svgEl.querySelector(".spark-hover-dot");
      if (tip) tip.classList.remove("visible");
      if (dot) dot.style.display = "none";
    }

    /** Функция buildSparklineHtml: выполняет соответствующий этап клиентского дашборда.

     * Параметры: pts, decimals, suffix. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildSparklineHtml(pts, decimals, suffix) {
      if (!appSettings.showSparklines || pts.length < 2) return "";
      const vals = pts.map(p => p.val);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const span = maxV - minV;
      const w = 130;
      const h = 28;
      const padY = 4;
      const padRight = 4;

      const coords = vals.map((v, i) => {
        const x = (i / (vals.length - 1)) * (w - padRight);
        const y = span === 0 ? (h / 2) : (h - padY - ((v - minV) / span) * (h - padY * 2));
        return [x.toFixed(1), y.toFixed(1)];
      });

      const firstV = vals.at(0);
      const lastV = vals.at(-1);
      const strokeColor = lastV > firstV ? "#15803d" : (lastV < firstV ? "#dc2626" : "#2563eb");
      const polyPts = coords.map(c => c.join(",")).join(" ");
      const firstPt = coords.at(0);
      const lastPt = coords.at(-1);

      let defsSvg = "";
      let areaSvg = "";
      if (appSettings.sparklineFill) {
        const uid = Math.random().toString(36).slice(2, 9);
        const gradId = "spg_" + uid;
        const fadeId = "spf_" + uid;
        const maskId = "spm_" + uid;
        const areaPts = firstPt.at(0) + "," + h + " " + polyPts + " " + lastPt.at(0) + "," + h;
        defsSvg =
          '<defs>' +
            '<linearGradient id="' + gradId + '" x1="0" y1="0" x2="0" y2="1">' +
              '<stop offset="0%" stop-color="' + strokeColor + '" stop-opacity="0.20"/>' +
              '<stop offset="100%" stop-color="' + strokeColor + '" stop-opacity="0.0"/>' +
            '</linearGradient>' +
            '<linearGradient id="' + fadeId + '" x1="0" y1="0" x2="1" y2="0">' +
              '<stop offset="0%" stop-color="#ffffff" stop-opacity="0.1"/>' +
              '<stop offset="12%" stop-color="#ffffff" stop-opacity="1"/>' +
              '<stop offset="88%" stop-color="#ffffff" stop-opacity="1"/>' +
              '<stop offset="100%" stop-color="#ffffff" stop-opacity="0.1"/>' +
            '</linearGradient>' +
            '<mask id="' + maskId + '"><rect x="0" y="0" width="' + w + '" height="' + h + '" fill="url(#' + fadeId + ')"/></mask>' +
          '</defs>';
        areaSvg = '<polygon fill="url(#' + gradId + ')" mask="url(#' + maskId + ')" points="' + areaPts + '"/>';
      }

      const serializedPts = escapeHtml(JSON.stringify(pts.map((p, i) => ({
        x: coords[i][0],
        y: coords[i][1],
        d: fmtRuDate(p.date),
        v: fmt(p.val, decimals) + suffix
      }))));

      const hoverEvents = (appSettings.showSparklines && appSettings.sparklineTooltip)
        ? ' onmousemove="onSparklineMove(event, this)" onmouseleave="onSparklineLeave(this)"'
        : '';

      return '<div class="spark-wrap">' +
        '<div class="spark-hover-tip"></div>' +
        '<svg class="tile-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" data-pts="' + serializedPts + '"' + hoverEvents + '>' +
          defsSvg + areaSvg +
          '<polyline fill="none" stroke="' + strokeColor + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + polyPts + '"/>' +
          '<circle cx="' + lastPt.at(0) + '" cy="' + lastPt.at(1) + '" r="2.7" fill="' + strokeColor + '"/>' +
          '<circle class="spark-hover-dot" cx="0" cy="0" r="3.4" fill="#ffffff" stroke="' + strokeColor + '" stroke-width="2" style="display:none;"/>' +
        '</svg>' +
      '</div>';
    }




    /** Функция formatTileVal: выполняет соответствующий этап клиентского дашборда.




     * Параметры: val, decimals, suffix. Логика: использует переданные значения и состояние приложения,




     * взаимодействует с DOM/данными согласно назначению функции.




     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */




    function formatTileVal(val, decimals, suffix) {
      if (val === null || val === undefined || isNaN(val)) return "—";
      return fmt(val, decimals) + suffix;
    }
    /** Функция getTileBadgeHtml: выполняет соответствующий этап клиентского дашборда.
     * Параметры: field. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function getTileBadgeHtml(field) {
      const badges = {
        keyRate:    { text: "%",  bg: "#0284c7", color: "#ffffff", border: "#0284c7" },
        ruonia:     { text: "R",  bg: "#0369a1", color: "#ffffff", border: "#0369a1" },
        RUSFARCN1W: { text: "¥%", bg: "#2563eb", color: "#ffffff", border: "#2563eb" },
        USD:        { text: "$",  bg: "#059669", color: "#ffffff", border: "#059669" },
        EUR:        { text: "€",  bg: "#0e7490", color: "#ffffff", border: "#0e7490" },
        GBP:        { text: "£",  bg: "#4f46e5", color: "#ffffff", border: "#4f46e5" },
        CNY:        { text: "¥",  bg: "#dc2626", color: "#ffffff", border: "#dc2626" },
        JPY:        { text: "¥",  bg: "#d97706", color: "#ffffff", border: "#d97706" },
        gold:       { text: "Au", bg: "#eab308", color: "#0f172a", border: "#ca8a04" },
        SBER: {
          bg: "#21a038", color: "#fff", border: "#21a038",
          svg: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7L11 16l-4-4"/><circle cx="12" cy="12" r="9"/></svg>'
        },
        AFLT: {
          bg: "#004b93", color: "#fff", border: "#004b93",
          svg: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 15c5-1 10-4 16-8-2 5-6 9-12 10l-4-2z" fill="#ff6b00"/><path d="M3 12c6-1 12-4 18-7-3 4-8 7-14 8l-4-1z" fill="#ffffff"/></svg>'
        },
        DOMRF: {
          bg: "#8bc540", color: "#0f172a", border: "#76b02d",
          svg: '<svg viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11l8-6 8 6"/><path d="M6 10v9h12v-9"/></svg>'
        },
        VTBR: {
          bg: "#002882", color: "#fff", border: "#002882",
          svg: '<svg viewBox="0 0 24 24" fill="none"><rect x="5" y="7" width="14" height="2.2" rx="1" fill="#38bdf8"/><rect x="4" y="11" width="14" height="2.2" rx="1" fill="#38bdf8"/><rect x="3" y="15" width="14" height="2.2" rx="1" fill="#38bdf8"/></svg>'
        }
      };
      const b = badges[field];
      if (!b) return "";
      const style = 'style="background:' + b.bg + '; color:' + b.color + '; border-color:' + b.border + ';"';
      return '<span class="tile-ico" ' + style + '>' + (b.svg || escapeHtml(b.text)) + '</span>';
    }

    /** Функция renderTiles: выполняет соответствующий этап клиентского дашборда.

     * Параметры: containerId, tiles, catClass, targetDt. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function renderTiles(containerId, tiles, catClass, targetDt) {
      const el = document.getElementById(containerId);
      if (!el) return;
      const sq = String.fromCharCode(39);
      el.innerHTML = tiles.map(t => {
        const rawVal = t.row ? t.row[t.field] : null;
        const hasVal = rawVal !== null && rawVal !== undefined && !isNaN(rawVal);
        const displayVal = hasVal ? formatTileVal(rawVal, t.decimals, t.suffix) : "Нет данных";
        const copyNum = hasVal ? fmt(rawVal, t.decimals) : "";

        const pts = (hasVal && targetDt) ? getIndicatorSeriesUpTo(t.field, t.rows, targetDt) : [];
        const deltaHtml = buildDeltaHtml(pts, t.decimals, t.isRate);
        const sparkHtml = buildSparklineHtml(pts, t.decimals, t.suffix);

        const titleBlock = tag("span", 'class="tile-title-wrap"',
          getTileBadgeHtml(t.field) + tag("span", 'class="tile-title-text"', escapeHtml(t.label))
        );
        const head = tag("div", 'class="tile-head"',
          titleBlock + tag("span", 'class="tile-code"', escapeHtml(t.code))
        );

        const copyTitleAttr = (hasVal && appSettings.clickToCopy) ? ' title="Нажмите, чтобы скопировать значение"' : "";
        const val = tag("div", 'class="tile-value' + (hasVal ? "" : " is-empty") + '"', displayVal);
        const mainRow = tag("div", 'class="tile-main"' + copyTitleAttr, val + deltaHtml);

        const fullLabel = t.label + " (" + t.code + ")";
        const safeFullLabel = fullLabel.replace(/'/g, "");
        const copyableCls = (hasVal && appSettings.clickToCopy) ? " copyable" : "";
        const clickAttr = (hasVal && appSettings.clickToCopy)
          ? ' onclick="copyTileValue(' + sq + copyNum + sq + ', ' + sq + displayVal + sq + ', ' + sq + safeFullLabel + sq + ')"'
          : "";


        return tag("div", 'class="tile ' + catClass + copyableCls + '"' + clickAttr, head + mainRow + sparkHtml);
      }).join("");
    }

    /** Функция renderAllSummaryTiles: выполняет соответствующий этап клиентского дашборда.

     * Параметры: row. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function renderAllSummaryTiles(row) {

      const targetDt = row ? row.date : null;
      renderTiles("tilesRates", [
        { label: "Ключевая ставка", code: "ЦБ РФ", field: "keyRate",    rows: cbrRows,  row, decimals: 2, suffix: "%",  isRate: true },
        { label: "RUONIA",          code: "ЦБ РФ", field: "ruonia",     rows: cbrRows,  row, decimals: 2, suffix: "%",  isRate: true },
        { label: "RUSFARCN1W",      code: "MOEX",  field: "RUSFARCN1W", rows: moexRows, row, decimals: 2, suffix: "%",  isRate: true }
      ], "cat-rates", targetDt);

      renderTiles("tilesCurrencies", [
        { label: "Доллар США",      code: "USD-840", field: "USD",  rows: cbrRows, row, decimals: 4, suffix: " ₽", isRate: false },
        { label: "Евро",            code: "EUR-978", field: "EUR",  rows: cbrRows, row, decimals: 4, suffix: " ₽", isRate: false },
        { label: "Фунт стерлингов", code: "GBP-826", field: "GBP",  rows: cbrRows, row, decimals: 4, suffix: " ₽", isRate: false },
        { label: "Китайский юань",  code: "CNY-156", field: "CNY",  rows: cbrRows, row, decimals: 4, suffix: " ₽", isRate: false },
        { label: "Японская иена",   code: "JPY-392", field: "JPY",  rows: cbrRows, row, decimals: 6, suffix: " ₽", isRate: false },
        { label: "Золото",          code: "AU-A98",  field: "gold", rows: cbrRows, row, decimals: 2, suffix: " ₽", isRate: false }
      ], "cat-cur", targetDt);

            renderTiles("tilesStocks", [
        { label: "Сбербанк", code: "SBER",  field: "SBER",  rows: moexRows, row, decimals: 3, suffix: " ₽", isRate: false },
        { label: "Аэрофлот", code: "AFLT",  field: "AFLT",  rows: moexRows, row, decimals: 3, suffix: " ₽", isRate: false },
        { label: "ДОМ.РФ",   code: "DOMRF", field: "DOMRF", rows: moexRows, row, decimals: 3, suffix: " ₽", isRate: false },
        { label: "ВТБ",      code: "VTBR",  field: "VTBR",  rows: moexRows, row, decimals: 3, suffix: " ₽", isRate: false }
      ], "cat-stock", targetDt);

}
/** Функция getSummaryBounds: выполняет соответствующий этап клиентского дашборда.
 * Параметры: нет. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function getSummaryBounds() {
const allDates = [
...moexRows.map(r => r.date),
...cbrRows.map(r => r.date)
].filter(Boolean).sort();
if (!allDates.length) return { minDt: null, maxDt: null };
return { minDt: allDates.at(0), maxDt: allDates.at(-1) };
}
/** Функция updateSummaryStepButtons: выполняет соответствующий этап клиентского дашборда.
 * Параметры: currentDt, minDt, maxDt. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function updateSummaryStepButtons(currentDt, minDt, maxDt) {
const prevBtn = document.getElementById("btnPrevSummaryDate");
const nextBtn = document.getElementById("btnNextSummaryDate");
if (!prevBtn || !nextBtn) return;
if (!currentDt || !minDt || !maxDt) {
prevBtn.disabled = true;
nextBtn.disabled = true;
return;
}
prevBtn.disabled = currentDt <= minDt;
nextBtn.disabled = currentDt >= maxDt;
}
/** Функция stepSummaryDate: выполняет соответствующий этап клиентского дашборда.
 * Параметры: deltaDays. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function stepSummaryDate(deltaDays) {
const sumInput = document.getElementById("summaryDate");
const { minDt, maxDt } = getSummaryBounds();
if (!sumInput || !sumInput.value || !minDt || !maxDt) return;
const nextDt = shiftIsoDays(sumInput.value, deltaDays);
if (nextDt < minDt || nextDt > maxDt) return;
sumInput.value = nextDt;
renderLastDealSummary();
showActionToast("Сводка за " + fmtRuDate(nextDt));
}
/** Функция onSummaryDateChange: выполняет соответствующий этап клиентского дашборда.
 * Параметры: нет. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function openSummaryDatePicker() {
  const inp = document.getElementById("summaryDate");
  if (!inp) return;
  if (typeof inp.showPicker === "function") {
    try { inp.showPicker(); return; } catch (e) {}
  }
  inp.focus();
  inp.click();
}
function onSummaryDateChange() { renderLastDealSummary(); }

    /** Функция getPreferredSummaryDate: выполняет соответствующий этап клиентского дашборда.
     * Параметры: minDt, maxDt. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function getPreferredSummaryDate(minDt, maxDt) {
      const todayIso = getTodayIso();
      if (todayIso >= minDt && todayIso <= maxDt) {
        return todayIso;
      }
      return maxDt;
    }

    /** Функция renderLastDealSummary: выполняет соответствующий этап клиентского дашборда.

     * Параметры: forceDefault = false. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function renderLastDealSummary(forceDefault = false) {
      const sumInput = document.getElementById("summaryDate");
      const { minDt, maxDt } = getSummaryBounds();
      if (!minDt || !maxDt || (!moexRows.length && !cbrRows.length)) {
        lastDealRow = null;
        renderAllSummaryTiles(null);
        updateSummaryStepButtons(null, null, null);
        return;
      }
      const preferredDt = getPreferredSummaryDate(minDt, maxDt);
      if (sumInput) {
        sumInput.min = minDt;
        sumInput.max = maxDt;
        if (forceDefault || !sumInput.value || sumInput.value > maxDt || sumInput.value < minDt) {
          sumInput.value = preferredDt;
        }
      }
      const targetDt = (sumInput && sumInput.value) ? sumInput.value : preferredDt;
      const sumDisp = document.getElementById("summaryDateDisplay");
      if (sumDisp) sumDisp.value = fmtRuDate(targetDt);
      lastDealRow = buildSummaryRow(targetDt);
      renderAllSummaryTiles(lastDealRow);
      updateSummaryStepButtons(targetDt, minDt, maxDt);
	  requestAnimationFrame(syncStickyTop);
    }

    let sortDateAsc = true;

    /** Функция toggleGlobalDateSort: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function toggleGlobalDateSort() {
      sortDateAsc = !sortDateAsc;
      const label = "Дата: " + (sortDateAsc ? "↑" : "↓");
      const b1 = document.getElementById("sortMoexBtn");
      const b2 = document.getElementById("sortCbrBtn");
      if (b1) b1.textContent = label;
      if (b2) b2.textContent = label;
      renderMoex();
      renderCbr();
      if (document.getElementById("tab-raw")?.classList.contains("active")) {
        renderRawTab();
      }
      showActionToast("Сортировка всех таблиц: " + (sortDateAsc ? "сначала старые ↑" : "сначала новые ↓"));
    }
    const toggleSortMoex = toggleGlobalDateSort;
    const toggleSortCbr = toggleGlobalDateSort;

/** Функция initRawChips: выполняет соответствующий этап клиентского дашборда.

 * Параметры: нет. Логика: использует переданные значения и состояние приложения,

 * взаимодействует с DOM/данными согласно назначению функции.

 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

function initRawChips() {
      const menu = document.getElementById("ddRawGroupMenu");
      const bar = document.getElementById("rawChipsBar");
      if (!menu || !bar) return;

      menu.innerHTML = RAW_CHIP_GROUPS.map((g, idx) => {
        const isSel = idx === activeRawGroupIndex;
        return tag(
          "button",
          'type="button" data-val="' + idx + '"' + (isSel ? ' class="selected"' : '') + ' onclick="onRawGroupChange(' + idx + ')"',
          escapeHtml(g.title)
        );
      }).join("");

      const currentGroup = RAW_CHIP_GROUPS.at(activeRawGroupIndex) || RAW_CHIP_GROUPS.at(0);
      syncCustomSelectUI("ddRawGroup", activeRawGroupIndex, currentGroup.title);

      if (!currentGroup.ids.includes(activeRawIndicator)) {
        activeRawIndicator = currentGroup.ids.at(0);
      }

      const sq = String.fromCharCode(39);
      bar.innerHTML = currentGroup.ids.map(id => {
        const ind = RAW_INDICATORS.find(x => x.id === id);
        if (!ind) return "";
        const cls = "chip-btn" + (ind.id === activeRawIndicator ? " active" : "");
        return tag("button", 'class="' + cls + '" onclick="selectRawIndicator(' + sq + ind.id + sq + ')"', escapeHtml(ind.label));
      }).join("");
      requestAnimationFrame(syncStickyTop);
    }

    /** Функция onRawGroupChange: выполняет соответствующий этап клиентского дашборда.

     * Параметры: idx. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function onRawGroupChange(idx) {
      closeDropdowns();
      activeRawGroupIndex = Number(idx) || 0;
      const currentGroup = RAW_CHIP_GROUPS.at(activeRawGroupIndex) || RAW_CHIP_GROUPS.at(0);
      activeRawIndicator = currentGroup.ids.at(0);
      initRawChips();
      renderRawTab();
      const ind = RAW_INDICATORS.find(x => x.id === activeRawIndicator);
      showActionToast("Категория: " + currentGroup.title + (ind ? " (" + ind.label + ")" : ""));
    }

    /** Функция selectRawIndicator: выполняет соответствующий этап клиентского дашборда.

     * Параметры: id. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function selectRawIndicator(id) {
      const gIdx = RAW_CHIP_GROUPS.findIndex(g => g.ids.includes(id));
      if (gIdx >= 0) activeRawGroupIndex = gIdx;
      activeRawIndicator = id;
      initRawChips();
      renderRawTab();
      const ind = RAW_INDICATORS.find(x => x.id === id);
      if (ind) showActionToast("Показатель: " + ind.label);
    }

    /** Функция buildRawRowsForIndicator: выполняет соответствующий этап клиентского дашборда.

     * Параметры: indId. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function buildRawRowsForIndicator(indId) {
      const cfg = RAW_INDICATORS.find(x => x.id === indId) || RAW_INDICATORS.at(0);
      const store = rawStore[indId] || rawStore[cfg.id];
      const onlyActive = document.getElementById("rawOnlyActiveDays")?.checked;

      let from, to;
      try { ({ from, to } = getSelectedPeriod()); }
      catch (e) { return { columns: [], rows: [], cfg }; }

      const cbrMap = new Map(cbrRows.map(r => [r.date, r]));
      const moexMap = new Map(moexRows.map(r => [r.date, r]));
      const allExtraKeys = new Set();
      for (const entry of store.byDate.values()) {
        if (entry && entry.fields) Object.keys(entry.fields).forEach(k => allExtraKeys.add(k));
      }
      const extraColumns = Array.from(allExtraKeys);

      const publishedEntries = Array.from(store.byDate.values())
        .filter(e => e && e.effectiveDate && e.rawVal != null)
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
      const maxKnownEffectiveDt = publishedEntries.length ? publishedEntries.at(-1).effectiveDate : null;

      const dayBeforeStart = shiftIsoDays(from, -1);
      let prevEffective = lastValOnOrBefore(cbrRows, dayBeforeStart, indId) ?? lastValOnOrBefore(moexRows, dayBeforeStart, indId);

      const calendarDays = buildCalendarRange(from, to);
      const rows = [];

      for (const calDt of calendarDays) {
        const summaryObj = cbrMap.get(calDt) || moexMap.get(calDt);
        let effectiveVal = summaryObj ? summaryObj[indId] : null;
        if (effectiveVal === null && maxKnownEffectiveDt && calDt <= maxKnownEffectiveDt) {
          for (const pe of publishedEntries) {
            if (pe.effectiveDate <= calDt) effectiveVal = pe.rawVal;
            else break;
          }
        }
        const rawEntry = store.byDate.get(calDt) || null;

        const hasChange = effectiveVal !== null && prevEffective !== null && effectiveVal !== prevEffective;
        prevEffective = effectiveVal;

        if (onlyActive && !rawEntry && !hasChange) continue;

        rows.push({
          calDate: calDt,
          isOffDay: isRuHolidayOrWeekend(calDt),
          tradeDate: rawEntry ? rawEntry.tradeDate : null,
          effectiveDate: rawEntry ? rawEntry.effectiveDate : null,
          rawVal: rawEntry ? rawEntry.rawVal : null,
          effectiveVal,
          fields: rawEntry ? rawEntry.fields : null
        });
      }
      return { columns: extraColumns, rows, cfg };
    }

        /** Функция renderRawTab: выполняет соответствующий этап клиентского дашборда.

         * Параметры: fromToggle. Логика: использует переданные значения и состояние приложения,

         * взаимодействует с DOM/данными согласно назначению функции.

         * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

        function renderRawTab(fromToggle) {
      const thead = document.getElementById("rawThead");
      const tbody = document.getElementById("rawBody");
      const diag = document.getElementById("rawDiag");
      const { columns, rows, cfg } = buildRawRowsForIndicator(activeRawIndicator);
      const todayIso = getTodayIso();

    if (fromToggle === true) {
      const onlyActive = Boolean(document.getElementById("rawOnlyActiveDays")?.checked);
      appSettings.hideEmptyRawDays = onlyActive;
      saveAppSettings();
      showActionToast(onlyActive ? "Пустые даты скрыты" : "Показаны все календарные даты");
    }


      setBadge("rawBadge", rows.some(r => r.tradeDate) ? "ok" : "", cfg.label);

      if (!rows.length || (!moexRows.length && !cbrRows.length)) {
        thead.innerHTML = tag("tr", "", tag("th", "", "Календарная дата") + tag("th", "", "Статус"));
        tbody.innerHTML = tag("tr", "", tag("td", 'colspan="2" class="empty-msg"', "Нет загруженных данных. Нажмите «Загрузить всё» в шапке страницы."));
        requestAnimationFrame(rebuildFloatingRawHeader);
        return;
      }

           const baseHeaders = [
        "Календарная дата " + (sortDateAsc ? "↑" : "↓") + tag("span", 'class="th-sub"', "нажмите для сортировки"),
        "Дата торгов / базы" + tag("span", 'class="th-sub"', "в источнике данных"),
        "Дата вступления в силу" + tag("span", 'class="th-sub"', "когда действует"),
        "Значение в источнике" + tag("span", 'class="th-sub"', escapeHtml(cfg.label)),
        "Действующее в итог" + tag("span", 'class="th-sub"', "в сводной таблице")
      ];
      const extraHeaders = columns.map(col => {
        const ruTitle = getFieldRussianLabel(col);
        return escapeHtml(ruTitle) + tag("span", 'class="th-sub"', escapeHtml(col));
      });
      thead.innerHTML = tag("tr", "", [...baseHeaders, ...extraHeaders].map((h, idx) => {
        const attrs = [
          idx === 0 ? 'onclick="toggleGlobalDateSort()"' : "",
          idx <= 2 ? 'class="th-date-col"' : ""
        ].filter(Boolean).join(" ");
        return tag("th", attrs, h);
      }).join(""));

      const sortedRows = [...rows].sort((a, b) => sortDateAsc ? a.calDate.localeCompare(b.calDate) : b.calDate.localeCompare(a.calDate));
      tbody.innerHTML = sortedRows.map(r => {
        const trClass = [
          r.isOffDay ? "row-off" : (r.tradeDate ? "row-has-data" : ""),
          r.calDate === todayIso ? "row-today" : ""
        ].filter(Boolean).join(" ");
        const extraCells = columns.map(col => {
          const valStr = r.fields ? escapeHtml(fmtAny(r.fields[col])) : "—";
          return fmtCellTd(valStr);
        }).join("");
        const rawFormatted = fmt(r.rawVal, cfg.decimals);
        const cells = [
          tag("td", 'class="date"', formatDateColHtml(r.calDate, todayIso)),
          fmtCellTd(r.tradeDate ? fmtRuDate(r.tradeDate) : "—", "date-cell"),
          fmtCellTd(r.effectiveDate ? fmtRuDate(r.effectiveDate) : "—", "date-cell"),
          rawFormatted === "—" ? fmtCellTd("—") : tag("td", "", tag("strong", "", rawFormatted)),
          fmtCellTd(fmt(r.effectiveVal, cfg.decimals)),
          extraCells
        ].join("");

        return tag("tr", trClass ? 'class="' + trClass + '"' : "", cells);
      }).join("");

      const activeCount = rows.filter(r => r.tradeDate).length;
      diag.innerHTML = tag("strong", "", "Выбран показатель:") + " " + escapeHtml(cfg.label) +
        " &bull; Календарных дней в таблице: " + tag("strong", "", String(rows.length)) +
        " (из них дней с публикацией или торгами: " + tag("strong", "", String(activeCount)) + ").";
      requestAnimationFrame(rebuildFloatingRawHeader);
    }

    /** Функция buildFloatingHeaderHtml: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

      const FLOATING_TABLE_CONFIGS = [
      { barId: "rawFloatingHead",  wrapId: "rawTableWrap",  tableId: "rawTable",  tabId: "tab-raw",     stickyHeadSelector: "#rawStickyHead" },
      { barId: "moexFloatingHead", wrapId: "moexTableWrap", tableId: "moexTable", tabId: "tab-summary", stickyHeadSelector: ".section-card.moex > .sec-head" },
      { barId: "cbrFloatingHead",  wrapId: "cbrTableWrap",  tableId: "cbrTable",  tabId: "tab-summary", stickyHeadSelector: ".section-card.cbr > .sec-head" }
    ];

    function buildFloatingHeaderFor(cfg) {
      const bar = document.getElementById(cfg.barId);
      const table = document.getElementById(cfg.tableId);
      if (!bar || !table) return false;
      const origThs = Array.from(table.querySelectorAll("thead th"));
      if (!origThs.length) return false;

      const firstTh = origThs.at(0);
      const firstRect = firstTh ? firstTh.getBoundingClientRect() : null;
      if (!firstRect || firstRect.width === 0) return false;

      const thead = table.querySelector("thead");
      const theadH = thead ? Math.round(thead.getBoundingClientRect().height) : 0;
      const colWidths = origThs.map(th => th.getBoundingClientRect().width);
      const totalW = table.getBoundingClientRect().width;

      const thsHtml = origThs.map((th, idx) => {
        const clsAttr = th.className ? ' class="' + th.className + '"' : "";
        return tag("th", clsAttr + ' style="width:' + colWidths[idx] + 'px; min-width:' + colWidths[idx] + 'px; max-width:' + colWidths[idx] + 'px;"', th.innerHTML);
      }).join("");

      const cornerHtml = tag(
        "div",
        'class="floating-corner-th" style="width:' + colWidths.at(0) + 'px;"',
        firstTh.innerHTML
      );

      bar.innerHTML = cornerHtml + tag("table", 'style="width:' + totalW + 'px;"', tag("thead", "", tag("tr", "", thsHtml)));
      if (theadH > 0) bar.style.height = theadH + "px";
      bar.dataset.ready = "1";
      return true;
    }

    function updateFloatingHeaderFor(cfg) {
      const bar = document.getElementById(cfg.barId);
      const wrap = document.getElementById(cfg.wrapId);
      const table = document.getElementById(cfg.tableId);
      const tab = document.getElementById(cfg.tabId);
      const stickyHead = document.querySelector(cfg.stickyHeadSelector);
      const parentCollapsible = table ? table.closest(".collapsible") : null;

      if (!bar || !wrap || !table || !tab || !tab.classList.contains("active") ||
          (parentCollapsible && parentCollapsible.classList.contains("collapsed")) ||
          window.innerWidth <= 700) {
        if (bar) bar.classList.remove("visible");
        return;
      }

      const thead = table.querySelector("thead");
      if (!thead || !thead.querySelector("th")) {
        bar.classList.remove("visible");
        return;
      }

      const stickyBottom = stickyHead
        ? Math.floor(stickyHead.getBoundingClientRect().bottom) + 10
        : 210;

      const theadRect = thead.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();

      const shouldShow = theadRect.top < stickyBottom && (wrapRect.bottom - theadRect.height) > stickyBottom;
      if (!shouldShow) {
        bar.classList.remove("visible");
        return;
      }

      if (bar.dataset.ready !== "1") {
        if (!buildFloatingHeaderFor(cfg)) return;
      }

      bar.style.zIndex = "75";
      bar.style.top = stickyBottom + "px";
      bar.style.left = wrapRect.left + "px";
      bar.style.width = wrapRect.width + "px";
      bar.classList.add("visible");

      const innerTable = bar.querySelector("table");
      if (innerTable) {
        innerTable.style.transform = "translateX(" + (-wrap.scrollLeft) + "px)";
      }
    }

    function updateFloatingRawHeader() {
      FLOATING_TABLE_CONFIGS.forEach(updateFloatingHeaderFor);
    }

    function rebuildFloatingRawHeader() {
      FLOATING_TABLE_CONFIGS.forEach(cfg => {
        const bar = document.getElementById(cfg.barId);
        if (bar) bar.dataset.ready = "0";
        buildFloatingHeaderFor(cfg);
        updateFloatingHeaderFor(cfg);
      });
    }

    window.addEventListener("scroll", updateFloatingRawHeader, { passive: true });
    window.addEventListener("resize", () => {
      syncStickyTop();
      rebuildFloatingRawHeader();
    });
    FLOATING_TABLE_CONFIGS.forEach(cfg => {
      const wrapEl = document.getElementById(cfg.wrapId);
      if (wrapEl) wrapEl.addEventListener("scroll", () => updateFloatingHeaderFor(cfg), { passive: true });
    });
    /** Функция exportRawCSV: выполняет соответствующий этап клиентского дашборда.
     * Параметры: нет. Логика: использует переданные значения и состояние приложения,
     * взаимодействует с DOM/данными согласно назначению функции.
     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
    function exportRawCSV() {
      const { columns, rows, cfg } = buildRawRowsForIndicator(activeRawIndicator);
      if (!rows.length) return alert("Нет данных для экспорта.");
      const head = [
        "Календарная дата", "Дата торгов / базы", "Дата вступления в силу",
        "Значение в источнике (" + cfg.label + ")", "Действующее в итог",
        ...columns.map(col => getFieldRussianLabel(col) + " [" + col + "]")
      ];
      const body = rows.map(r => [
        fmtRuDate(r.calDate),
        r.tradeDate ? fmtRuDate(r.tradeDate) : "",
        r.effectiveDate ? fmtRuDate(r.effectiveDate) : "",
        fmt(r.rawVal, cfg.decimals),
        fmt(r.effectiveVal, cfg.decimals),
        ...columns.map(col => r.fields ? fmtAny(r.fields[col]) : "")
      ].join(";"));
      downloadCsv(head, body, "raw_" + cfg.id);
    }

    /** Функция exportMoexCSV: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function exportMoexCSV() {
      if (!moexRows.length) return alert("Нет данных MOEX для экспорта.");
      const head = ["Дата", "SBER", "AFLT", "DOMRF", "VTBR", "RUSFARCN1W"];
      const body = moexRows.map(r => [fmtRuDate(r.date), fmt(r.SBER, 3), fmt(r.AFLT, 3), fmt(r.DOMRF, 3), fmt(r.VTBR, 3), fmt(r.RUSFARCN1W, 2)].join(";"));
      downloadCsv(head, body, "moex");
    }

    /** Функция exportCbrCSV: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function exportCbrCSV() {
      if (!cbrRows.length) return alert("Нет данных ЦБ РФ для экспорта.");
      const head = ["Дата", "Ключевая ставка", "RUONIA", "USD", "EUR", "GBP", "CNY", "JPY", "Золото"];
      const body = cbrRows.map(r => [fmtRuDate(r.date), fmt(r.keyRate, 2), fmt(r.ruonia, 2), fmt(r.USD, 4), fmt(r.EUR, 4), fmt(r.GBP, 4), fmt(r.CNY, 4), fmt(r.JPY, 6), fmt(r.gold, 2)].join(";"));
      downloadCsv(head, body, "cbr");
    }

    /** Функция exportLastDealCSV: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function exportLastDealCSV() {
      if (!lastDealRow) return alert("Нет данных для экспорта. Загрузите данные и выберите дату.");
      const head = ["Дата", "Ключевая ставка", "RUONIA", "RUSFARCN1W", "USD", "EUR", "GBP", "CNY", "JPY", "Золото", "SBER", "AFLT", "DOMRF", "VTBR"];
      const r = lastDealRow;
      const body = [[fmtRuDate(r.date), fmt(r.keyRate, 2), fmt(r.ruonia, 2), fmt(r.RUSFARCN1W, 2), fmt(r.USD, 4), fmt(r.EUR, 4), fmt(r.GBP, 4), fmt(r.CNY, 4), fmt(r.JPY, 6), fmt(r.gold, 2), fmt(r.SBER, 3), fmt(r.AFLT, 3), fmt(r.DOMRF, 3), fmt(r.VTBR, 3)].join(";")];
      downloadCsv(head, body, "summary_" + fmtRuDate(r.date));
    }

    /** Функция exportCombinedCSV: выполняет соответствующий этап клиентского дашборда.

     * Параметры: нет. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function exportCombinedCSV() {
      if (!moexRows.length && !cbrRows.length) return alert("Нет данных.");
      const moexMap = new Map(moexRows.map(r => [r.date, r]));
      const cbrMap  = new Map(cbrRows.map(r => [r.date, r]));
      const allDates = Array.from(new Set([...moexRows.map(r => r.date), ...cbrRows.map(r => r.date)])).sort();
      const head = ["Дата", "Ключевая ставка", "RUONIA", "RUSFARCN1W", "USD", "EUR", "GBP", "CNY", "JPY", "Золото", "SBER", "AFLT", "DOMRF", "VTBR"];
      const body = allDates.map(dt => {
        const r = buildCombinedRow(dt, moexMap.get(dt), cbrMap.get(dt));
        return [fmtRuDate(r.date), fmt(r.keyRate, 2), fmt(r.ruonia, 2), fmt(r.RUSFARCN1W, 2), fmt(r.USD, 4), fmt(r.EUR, 4), fmt(r.GBP, 4), fmt(r.CNY, 4), fmt(r.JPY, 6), fmt(r.gold, 2), fmt(r.SBER, 3), fmt(r.AFLT, 3), fmt(r.DOMRF, 3), fmt(r.VTBR, 3)].join(";");
      });
      downloadCsv(head, body, "combined");
    }

    /** Функция downloadCsv: выполняет соответствующий этап клиентского дашборда.

     * Параметры: head, body, prefix. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function downloadCsv(head, body, prefix) {
      const sep = appSettings.csvDecimal === "." ? "," : ";";
      const formattedBody = appSettings.csvDecimal === "."
        ? body.map(line => line.split(";").map(cell => cell.replace(",", ".")).join(sep))
        : body;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\uFEFF" + [head.join(sep), ...formattedBody].join("\n")], { type: "text/csv;charset=utf-8;" }));
      a.download = prefix + "_" + fmtRuDate(getTodayIso()) + ".csv";
      a.click();
    }

    /** Функция loadAllDirect: выполняет соответствующий этап клиентского дашборда.

     * Параметры: triggerBtn. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    async function loadAllDirect(triggerBtn) {
      if (allLoadActive) { abortAllLoads(); setBtnState(triggerBtn, "loading", "Остановка..."); return; }
      try { getSelectedPeriod(); }
      catch (e) { setBtnState(triggerBtn, "warn", "! Ошибка"); document.getElementById("subtitle").textContent = e.message; return; }
      allLoadActive = true;
      setBtnState(triggerBtn, "loading", "Остановить всё");
      setFaviconState("loading");
      setTopProgress(35);
      try {
               const [ok1, ok2] = await Promise.all([
          loadMoex(document.getElementById("btnSecMoex")),
          loadCbr(document.getElementById("btnSecCbr"))
        ]);
        setTopProgress(100);
        if (ok1 && ok2) {
          setBtnState(triggerBtn, "done", "✓ Загружено");
          setFaviconState("done");
		  markDataUpdatedNow();
          showActionToast("Все данные (MOEX и ЦБ РФ) успешно загружены");
        } else if (!activeLoads.moex && !activeLoads.cbr) {
          setBtnState(triggerBtn, "warn", "! Есть ошибки");
          setFaviconState("warn");
          const failed = [!ok1 ? "MOEX" : "", !ok2 ? "ЦБ РФ" : ""].filter(Boolean).join(" и ");
          showActionToast("Загружено с ошибками (" + failed + ") — см. статус внизу таблицы");
        }
      } catch (e) {
        setTopProgress(100);
        setBtnState(triggerBtn, "warn", "! Ошибка");
        setFaviconState("warn");
        showActionToast("Ошибка загрузки: " + e.message);
      }

      finally {
        allLoadActive = false;
      }
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeSettingsDrawer();
        closeDropdowns();
        return;
      }
      const tagEl = document.activeElement ? document.activeElement.tagName : "";
      if (tagEl === "INPUT" || tagEl === "SELECT" || tagEl === "TEXTAREA") return;
      if (!document.getElementById("tab-summary")?.classList.contains("active")) return;
      if (e.key === "ArrowLeft") stepSummaryDate(-1);
      if (e.key === "ArrowRight") stepSummaryDate(1);
    });

       /** Функция applyExpandTablesSetting: выполняет соответствующий этап клиентского дашборда.

        * Параметры: нет. Логика: использует переданные значения и состояние приложения,

        * взаимодействует с DOM/данными согласно назначению функции.

        * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

       function applyExpandTablesSetting() {
      const shouldExpand = Boolean(appSettings.expandTables);
      document.querySelectorAll("#tab-summary .section-card.collapsible").forEach(sec => {
        sec.classList.toggle("collapsed", !shouldExpand);
      });
    }
    /* =====================================================================
       ЕДИНЫЙ КОНФИГ ЦВЕТОВ ТАБЛИЦ (менять все цвета таблиц можно здесь)
       ===================================================================== */
    const TABLE_THEME_CONFIG = {
      light: {
        "--th-bg": "#1e293b",
        "--th-text": "#f8fafc",
        "--th-sub-text": "#cbd5e1",
        "--th-border": "#334155",
        "--card": "#ffffff",
        "--text": "#0f172a",
        "--col-date-bg": "#f8fafc",
        "--col-date-text": "#0f172a",
        "--row-off": "#e2e8f0",
        "--row-off-text": "#475569",
        "--col-date-off-bg": "#cbd5e1",
        "--row-today": "#eff6ff",
        "--col-date-today-bg": "#dbeafe",
        "--today-accent": "#1d4ed8",
        "--row-hover": "#fef3c7",
        "--col-date-hover-bg": "#fde68a",
        "--hover-text": "#1c1917",
        "--hover-accent": "#d97706",
        "--hover-shadow": "0 6px 18px rgba(15, 23, 42, 0.14)",
        "--border": "#cbd5e1",
        "--border-strong": "#94a3b8"
      },
      dark: {
        "--th-bg": "#1e293b",
        "--th-text": "#f8fafc",
        "--th-sub-text": "#94a3b8",
        "--th-border": "#334155",
        "--card": "#111827",
        "--text": "#e2e8f0",
        "--col-date-bg": "#162033",
        "--col-date-text": "#cbd5e1",
        "--row-off": "#090e1a",
        "--row-off-text": "#64748b",
        "--col-date-off-bg": "#0d1424",
        "--row-today": "rgba(37, 99, 235, 0.22)",
        "--col-date-today-bg": "rgba(37, 99, 235, 0.34)",
        "--today-accent": "#60a5fa",
        "--row-hover": "#453211",
        "--col-date-hover-bg": "#5c4214",
        "--hover-text": "#ffffff",
        "--hover-accent": "#fbbf24",
        "--hover-shadow": "0 8px 22px rgba(0, 0, 0, 0.65)",
        "--border": "#1f2937",
        "--border-strong": "#334155"
      }
    };

    /** Функция applyTableThemeColors: выполняет соответствующий этап клиентского дашборда.

     * Параметры: themeName. Логика: использует переданные значения и состояние приложения,

     * взаимодействует с DOM/данными согласно назначению функции.

     * Результат: возвращаемое значение или обновлённое состояние интерфейса. */

    function applyTableThemeColors(themeName) {
      const palette = TABLE_THEME_CONFIG[themeName] || TABLE_THEME_CONFIG.light;
      const rootStyle = document.documentElement.style;
      for (const [cssVar, val] of Object.entries(palette)) {
        rootStyle.setProperty(cssVar, val);
      }
    }

    applyAllSettingsToUI();
    applyExpandTablesSetting();
    initCurrentMonthPeriod();
    initRawChips();
    renderAllSummaryTiles(null);
    setFaviconState("idle");
    requestAnimationFrame(syncStickyTop);

    const periodInpEl = document.getElementById("dateRangeDisplay");
    if (periodInpEl) {
      periodInpEl.addEventListener("input", () => {
        periodInpEl.value = formatRangeInputMask(periodInpEl.value);
      });
      periodInpEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); periodInpEl.blur(); }
      });
      periodInpEl.addEventListener("blur", commitManualPeriodInput);
    }

    const summaryInpEl = document.getElementById("summaryDateDisplay");
    if (summaryInpEl) {
      summaryInpEl.addEventListener("input", () => {
        const digits = summaryInpEl.value.replace(/\D/g, "").slice(0, 8);
        if (digits.length <= 2) summaryInpEl.value = digits;
        else if (digits.length <= 4) summaryInpEl.value = digits.slice(0, 2) + "." + digits.slice(2);
        else summaryInpEl.value = digits.slice(0, 2) + "." + digits.slice(2, 4) + "." + digits.slice(4, 8);
      });
      summaryInpEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); summaryInpEl.blur(); }
      });
      summaryInpEl.addEventListener("blur", commitManualSummaryDateInput);
    }

    if (appSettings.autoLoad) {
      loadAll(document.getElementById("btnAll"));
    }

  

/* =====================================================================
   РЕЖИМ JSON-БАЗЫ GITHUB PAGES
   Назначение: чтение накопленной сервером истории и перевод оригинальных
   исходных записей в те же структуры moexRows/cbrRows/rawStore, которые
   использует существующий интерфейс.
   ===================================================================== */

/** Преобразует дату ЦБ в ISO YYYY-MM-DD. Поддерживает dd.mm.yyyy и ISO. */
function dbDateIso(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Преобразует число/строку API в Number либо null, не меняя оригинал в rawStore. */
function dbNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Ищет значение в исходной строке по регулярному выражению имени поля.
 * Нужно для HTML-таблиц ЦБ, где названия колонок задаются заголовками страницы.
 */
function dbFindField(row, pattern) {
  const key = Object.keys(row || {}).find(name => pattern.test(name));
  return key ? row[key] : null;
}

/** Строит полный календарный ряд MOEX с переносом цен на выходные/праздники (1-в-1 как loadMoex). */
function dbMoexRows(db, from, to) {
  const branch = db.sources?.moex?.data || {};
  const stockMap = new Map();
  const indexMap = new Map();

  for (const [ticker, rows] of Object.entries(branch.stocks || {})) {
    for (const raw of rows || []) {
      const dt = raw.TRADEDATE;
      if (!dt) continue;
      const price = dbNumber(raw.WAPRICE ?? raw.CLOSE);
      if (!stockMap.has(dt)) stockMap.set(dt, {});
      if (price !== null) stockMap.get(dt)[ticker] = price;
      if (rawStore[ticker]) {
        rawStore[ticker].byDate.set(dt, {
          tradeDate: dt, effectiveDate: dt, rawVal: price, fields: { ...raw }
        });
      }
    }
  }

  for (const raw of branch.rusfarcn1w || []) {
    const tradeDate = raw.TRADEDATE;
    if (!tradeDate) continue;
    const value = dbNumber(raw.CLOSE ?? raw.WAPRICE);
    if (!indexMap.has(tradeDate)) indexMap.set(tradeDate, {});
    if (value !== null) indexMap.get(tradeDate).RUSFARCN1W = value;
    rawStore.RUSFARCN1W.byDate.set(tradeDate, {
      tradeDate, effectiveDate: shiftIsoDays(tradeDate, 1), rawVal: value, fields: { ...raw }
    });
  }

  const maxStockTradeDt = Array.from(stockMap.keys()).sort().at(-1) || null;
  const maxIndexEffDt = Array.from(indexMap.keys()).map(dt => shiftIsoDays(dt, 1)).sort().at(-1) || null;
  const todayIso = getTodayIso();
  const queryTo = to > todayIso ? todayIso : to;
  const latestKnownDt = [maxStockTradeDt, maxIndexEffDt, queryTo].filter(Boolean).sort().at(-1) || queryTo;
  const tableEndDt = latestKnownDt > to ? to : latestKnownDt;


  const safeFrom = shiftIsoDays(from, -14);
  if (safeFrom > tableEndDt) return [];

  const allDays = buildCalendarRange(safeFrom, tableEndDt);
  const lastKnown = { SBER: null, AFLT: null, DOMRF: null, VTBR: null, RUSFARCN1W: null };
  const series = [];

  for (const dt of allDays) {
    const sameDayStocks = stockMap.get(dt);
    if (sameDayStocks) {
      for (const { sec } of TICKERS) {
        if (sameDayStocks[sec] != null) lastKnown[sec] = sameDayStocks[sec];
      }
    }
    const prevDayIndex = indexMap.get(shiftIsoDays(dt, -1));
    if (prevDayIndex && prevDayIndex.RUSFARCN1W != null) {
      lastKnown.RUSFARCN1W = prevDayIndex.RUSFARCN1W;
    }

    if (dt >= from && dt <= tableEndDt) {
      series.push({
        date: dt,
        isOffDay: isRuHolidayOrWeekend(dt),
        SBER: lastKnown.SBER,
        AFLT: lastKnown.AFLT,
        DOMRF: lastKnown.DOMRF,
        VTBR: lastKnown.VTBR,
        RUSFARCN1W: lastKnown.RUSFARCN1W
      });
    }
  }
  return series;
}


/** Заполняет rawStore из оригинальных записей CBR; структура полей API не переименовывается. */
function dbSetRaw(indicator, date, value, fields, effectiveDate = date) {
  if (!rawStore[indicator] || !date) return;
  rawStore[indicator].byDate.set(effectiveDate, {
    tradeDate: date, effectiveDate, rawVal: value, fields: { ...fields }
  });
}

/** Строит временной ряд ЦБ с переносом валют/золота и действующими ставками. */
function dbCbrRows(db, from, to) {
  const src = db.sources?.cbr || {};
  const data = src.data || {};
  const currencies = data.currencies || {};
  const gold = data.gold || [];
  const ruonia = data.ruonia || [];
  const keyRates = data.key_rate || [];
  const calendar = db.sources?.calendar?.data?.years || {};
  Object.entries(calendar).forEach(([year, days]) => {
    prodCalendarCache.set(Number(year), new Set((days || []).map(x =>
      /^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? String(x) : `${year}-${String(x).padStart(2,"0")}`)));
  });

  const curMaps = {};
  for (const [code, list] of Object.entries(currencies)) {
    curMaps[code] = new Map();
    for (const raw of list || []) {
      const dt = dbDateIso(raw.Date);
      if (!dt) continue;
      const nominal = dbNumber(raw.Nominal);
      const value = dbNumber(raw.Value);
      const unit = dbNumber(raw.VunitRate);
      const rate = unit !== null ? unit : (value !== null && nominal ? value / nominal : null);
      curMaps[code].set(dt, rate);
      dbSetRaw(code, dt, rate, raw);
    }
  }
  const goldMap = new Map();
  for (const raw of gold || []) {
    const dt = dbDateIso(raw.Date);
    if (!dt) continue;
    const value = dbNumber(raw.Buy ?? raw.Sell);
    goldMap.set(dt, value);
    dbSetRaw("gold", dt, value, raw);
  }

  const keyList = [];
  for (const raw of keyRates || []) {
    const dt = dbDateIso(raw.EffectiveDate || raw.Date || raw.date || dbFindField(raw, /дата|effective/i));
    const value = dbNumber(raw.KeyRate ?? raw.Rate ?? raw.rate ?? dbFindField(raw, /ключев.*ставк|ставк|rate/i));
    if (!dt || value === null) continue;
    keyList.push({ dt, rate: value, raw });
    dbSetRaw("keyRate", dt, value, raw);
  }
  keyList.sort((a,b) => a.dt.localeCompare(b.dt));

  const ruoniaList = [];
  for (const raw of ruonia || []) {
    const tradeDate = dbDateIso(raw.ruoniaDate || raw.Date || raw.date || raw.D0 || dbFindField(raw, /дата ставки|дата|date/i));
    const pubDate = dbDateIso(dbFindField(raw, /публик|обновлен|pub/i) || raw.DateUpdate || raw.DatePub || raw.ruoniaPubDate);
    const rate = dbNumber(raw.ruoniaRate ?? raw.Rate ?? raw.rate ?? raw.ruo ?? dbFindField(raw, /ставк|rate|ruonia/i));
    if (!tradeDate || rate === null) continue;
    ruoniaList.push({ tradeDate, pubDate, rate, raw });
  }
  ruoniaList.sort((a,b) => a.tradeDate.localeCompare(b.tradeDate));
  ruoniaList.forEach((entry, index) => {
    // Совпадает с исходным алгоритмом: DateUpdate имеет приоритет; если его
    // нет, берётся дата следующей записи, иначе следующий рабочий день;
    // затем применяется +1 именно календарный день.
    const nextRecordDate = ruoniaList[index + 1]?.tradeDate || null;
    const anchor = entry.pubDate || nextRecordDate || getNextWorkdayIso(entry.tradeDate);
    entry.effectiveDate = shiftIsoDays(anchor, 1);
    // В Инспекторе дата строки — исходная дата RUONIA; effectiveDate хранит
    // дату начала действия, как и в оригинальном buildRuoniaEffectiveMap.
    rawStore.ruonia.byDate.set(entry.tradeDate, {
      tradeDate: entry.tradeDate, effectiveDate: entry.effectiveDate,
      rawVal: entry.rate, fields: { ...entry.raw }
    });
  });

  // Границы публикаций совпадают с исходной прямой загрузкой: не рисуем
  // будущие даты, для которых ещё нет ни одной опубликованной котировки.
  const todayIso = getTodayIso();
  const queryTo = to > todayIso ? todayIso : to;
  const maxCurDate = Object.values(curMaps).flatMap(map => Array.from(map.keys())).sort().at(-1) || null;
  const maxGoldDate = Array.from(goldMap.keys()).sort().at(-1) || null;
  const maxRuoniaEffDate = ruoniaList.map(x => x.effectiveDate).sort().at(-1) || null;
  const maxDataDt = [maxCurDate, maxGoldDate, maxRuoniaEffDate, queryTo].filter(Boolean).sort().at(-1) || queryTo;
  const tableEndDt = maxDataDt > to ? to : maxDataDt;
  const safeFrom = shiftIsoDays(from, -14);
  const allDays = buildCalendarRange(safeFrom, tableEndDt);
  const result = [];
  let lastCur = { USD:null, EUR:null, GBP:null, CNY:null, JPY:null };
  let lastGold = null, keyIndex = -1, ruoniaIndex = -1, lastKey = null, lastRuonia = null;
  for (const dt of allDays) {
    for (const code of Object.keys(lastCur)) if (curMaps[code]?.has(dt)) lastCur[code] = curMaps[code].get(dt);
    if (goldMap.has(dt)) lastGold = goldMap.get(dt);
    while (keyIndex + 1 < keyList.length && keyList[keyIndex + 1].dt <= dt) lastKey = keyList[++keyIndex].rate;
    while (ruoniaIndex + 1 < ruoniaList.length && ruoniaList[ruoniaIndex + 1].effectiveDate <= dt) lastRuonia = ruoniaList[++ruoniaIndex].rate;
    if (dt < from || dt > tableEndDt) continue;
    result.push({
      date: dt, isOffDay: isRuHolidayOrWeekend(dt), keyRate: lastKey,
      ruonia: lastRuonia,
      USD: lastCur.USD,
      EUR: lastCur.EUR,
      GBP: lastCur.GBP,
      CNY: lastCur.CNY,
      JPY: lastCur.JPY,
      gold: lastGold
    });
  }
  return result;
}
/** Форматирует ISO-метку времени в читаемый московский формат «ДД.ММ.ГГГГ в ЧЧ:ММ (МСК)». */
function formatMskDateTime(isoStr) {
  if (!isoStr) return "время не указано";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  try {
    const parts = new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit"
    }).formatToParts(d);
    const get = type => (parts.find(p => p.type === type) || {}).value || "";
    return `${get("day")}.${get("month")}.${get("year")} в ${get("hour")}:${get("minute")} (МСК)`;
  } catch (e) {
    return String(isoStr);
  }
}

/** Загружает JSON-базу с cache-busting; возвращает объект БД или сообщает об ошибке. */
async function fetchMarketDatabase() {
  const url = new URL("data/market_data.json", document.baseURI);
  url.searchParams.set("t", String(Date.now()));
  const response = await fetch(url.toString(), { cache: "no-store" });
  if (!response.ok) throw new Error(`JSON-база недоступна: HTTP ${response.status}`);
  return response.json();
}

/** Загружает данные из БД, фильтрует ряды выбранным периодом и обновляет весь UI. */
async function loadAllFromDatabase(triggerBtn) {
  if (allLoadActive) { abortAllLoads(); return; }
  let period;
  try { period = getSelectedPeriod(); }
  catch (e) { document.getElementById("subtitle").textContent = e.message; return; }
  allLoadActive = true;
  setBtnState(triggerBtn, "loading", "Загрузка БД…");
  setFaviconState("loading");
  try {
    const db = await fetchMarketDatabase();
    const meta = db.meta || {};
    const moexBranch = db.sources?.moex;
    const cbrBranch = db.sources?.cbr;
    const moexData = moexBranch?.data || {};
    const cbrData = cbrBranch?.data || {};
    const hasMoexRows = Object.values(moexData.stocks || {}).some(rows => Array.isArray(rows) && rows.length) ||
                        (moexData.rusfarcn1w || []).length > 0;
    const hasCbrRows = Object.values(cbrData.currencies || {}).some(rows => Array.isArray(rows) && rows.length) ||
                       [cbrData.gold, cbrData.ruonia, cbrData.key_rate].some(rows => Array.isArray(rows) && rows.length);
    const hasData = hasMoexRows || hasCbrRows;
    if (!hasData) {
      const msg = "JSON-база пока пуста. Запустите GitHub Actions для первичного сбора истории либо откройте Настройки → Источник загрузки данных и выберите «Напрямую из источников».";
      document.getElementById("subtitle").textContent = msg;
      showNotificationToast("База данных пока пуста", msg, "warn", 7000);
      setBtnState(triggerBtn, "warn", "База пуста");
      return false;
    }
    Object.keys(rawStore).forEach(k => { rawStore[k].byDate.clear(); rawStore[k].source = "GitHub JSON"; });
    const from = period.from, to = period.to;
    cbrRows = dbCbrRows(db, from, to);
    moexRows = dbMoexRows(db, from, to);
    const lastFilledMoex = findLastPublishedItem(moexRows, "SBER") || findLastPublishedItem(moexRows, "RUSFARCN1W");
    lastMoexTradeDate = lastFilledMoex ? lastFilledMoex.date : null;
    const lastFilledCbr = cbrRows.length ? cbrRows[cbrRows.length - 1].date : null;
    renderMoex();
    renderCbr();
    renderLastDealSummary(true);
    if (document.getElementById("tab-raw").classList.contains("active")) renderRawTab();
    const rawUpdated = meta.updated_at || db.updated_at || "";
    const formattedUpdated = formatMskDateTime(rawUpdated);
    document.getElementById("subtitle").textContent = `Из БД • обновлено ${formattedUpdated}`;
    setBadge("moexBadge", "ok", lastMoexTradeDate ? ("По " + fmtRuDate(lastMoexTradeDate)) : "GitHub JSON");
    setBadge("cbrBadge", "ok", lastFilledCbr ? ("По " + fmtRuDate(lastFilledCbr)) : "GitHub JSON");
    setBtnState(triggerBtn, "done", "✓ Загружено из БД");
    setFaviconState("done");
    addNetLog("ok", "DB", `Загружена JSON-база; обновлено: ${formattedUpdated}`);
    showActionToast("Данные загружены из JSON-базы", "ok");
    return true;
  } catch (error) {
    document.getElementById("subtitle").textContent = `Ошибка загрузки БД: ${error.message}`;
    addNetLog("err", "DB", error.message);
    showNotificationToast("Не удалось загрузить базу", error.message + " Переключитесь на прямой режим в настройках.", "err", 6000);
    setBtnState(triggerBtn, "warn", "Ошибка БД");
    return false;
  } finally {
    allLoadActive = false;
  }
}

/** Единая точка входа кнопки «Загрузить всё»: выбор источника по настройке. */
function loadAll(triggerBtn) {
  if ((appSettings.dataSourceMode || "db") === "direct") return loadAllDirect(triggerBtn);
  return loadAllFromDatabase(triggerBtn);
}


/* Делегирование событий: заменяет inline onclick/onchange исходного HTML.
   Выражения ограничены вызовами известных функций и безопасными DOM-аргументами. */
/** Функция resolveActionArgument: выполняет соответствующий этап клиентского дашборда.
 * Параметры: token, element, event. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function resolveActionArgument(token, element, event) {
  const value = token.trim();
  if (value === "this") return element;
  if (value === "event") return event;
  if (value === "this.checked") return Boolean(element.checked);
  if (value === "this.value") return element.value;
  let m = value.match(/^this\.querySelector\((['"])(.*?)\1\)$/);
  if (m) return element.querySelector(m[2]);
  m = value.match(/^document\.getElementById\((['"])(.*?)\1\)$/);
  if (m) return document.getElementById(m[2]);
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) return value.slice(1,-1);
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return undefined;
}
/** Функция splitActionArguments: выполняет соответствующий этап клиентского дашборда.
 * Параметры: text. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function splitActionArguments(text) {
  const result=[]; let current="", quote=null, depth=0;
  for (const ch of text) {
    if (quote) { current+=ch; if (ch===quote) quote=null; continue; }
    if (ch==="'" || ch==='"') { quote=ch; current+=ch; }
    else if (ch==="(") { depth++; current+=ch; }
    else if (ch===")") { depth--; current+=ch; }
    else if (ch==="," && depth===0) { result.push(current); current=""; }
    else current+=ch;
  }
  if (current.trim()) result.push(current);
  return result;
}
/** Функция runDelegatedAction: выполняет соответствующий этап клиентского дашборда.
 * Параметры: expression, element, event. Логика: использует переданные значения и состояние приложения,
 * взаимодействует с DOM/данными согласно назначению функции.
 * Результат: возвращаемое значение или обновлённое состояние интерфейса. */
function runDelegatedAction(expression, element, event) {
  for (const statement of expression.split(/;(?=(?:[^'"\\]|'[^']*'|"[^"]*")*$)/).map(x=>x.trim()).filter(Boolean)) {
    if (statement === "event.stopPropagation()") { event.stopPropagation(); continue; }
    const match=statement.match(/^([A-Za-z_$][\w$]*)\((.*)\)$/s);
    if (!match) continue;
    const fn=window[match[1]];
    if (typeof fn !== "function") { console.warn("Неизвестное действие интерфейса:",match[1]); continue; }
    const args=splitActionArguments(match[2]).map(x=>resolveActionArgument(x,element,event));
    fn(...args);
  }
}
document.addEventListener("click", event => {
  const element=event.target.closest("[data-action-click]");
  if (element) runDelegatedAction(element.getAttribute("data-action-click"),element,event);
});
document.addEventListener("change", event => {
  const element=event.target.closest("[data-action-change]");
  if (element) runDelegatedAction(element.getAttribute("data-action-change"),element,event);
});
