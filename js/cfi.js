/* Logica CFI (Compenso Forfettario di Impiego): contatori, classifica (D.P.R. 56/2022: sab/dom = 2x feriale),
   generazione sottoperiodi, distribuzione equa con vincoli/assenze (min 3 gg consecutivi) e cambi/sostituzioni. */
(function (g) {
  "use strict";

  var FEST = ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "09-04", "11-01", "12-08", "12-25", "12-26"];
  var pad = function (n) { return String(n).padStart(2, "0"); };
  var iso = function (d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  var parse = function (s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); };
  var addDays = function (s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d); };

  function pasquetta(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100;
    var h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    var l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    var n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
    return iso(new Date(y, Math.floor(n / 31) - 1, (n % 31) + 2));
  }

  function dow(s) { return parse(s).getDay(); } // 0 = dom, 6 = sab
  function isWe(s) { var w = dow(s); return w === 0 || w === 6; }
  function isFest(s) { return !isWe(s) && (FEST.indexOf(s.slice(5)) >= 0 || s === pasquetta(+s.slice(0, 4))); }

  // Giorni attivi di un sottoperiodo: di default lun-ven, esclusi i festivi infrasettimanali
  function giorniAttivi(p, noFest) {
    if (!p || !p.dal || !p.al || p.al < p.dal) return [];
    var nf = noFest !== false, ex = p.exDays || [], out = [];
    for (var s = p.dal; s <= p.al; s = addDays(s, 1)) {
      if (!p.we && isWe(s)) continue;
      if (nf && isFest(s)) continue;
      if (ex.indexOf(s) >= 0) continue;
      out.push(s);
    }
    return out;
  }

  // Divide un intervallo [dal, al] in sottoperiodi settimanali (lun-dom)
  function creaSottoperiodi(dal, al, posti, we, noFest) {
    if (!dal || !al || al < dal) return [];
    var out = [], cur = dal, k = 1;
    while (cur <= al) {
      var w = dow(cur), toSun = w === 0 ? 0 : 7 - w;
      var fine = addDays(cur, toSun);
      if (fine > al) fine = al;
      var p = { id: "s" + k, label: "S" + k, dal: cur, al: fine, posti: +posti > 0 ? +posti : 8, we: !!we, exDays: [] };
      if (giorniAttivi(p, noFest).length) { out.push(p); k++; }
      cur = addDays(fine, 1);
    }
    return out;
  }

  // Indisponibilità nel giorno d da absences.json (escluse richieste rifiutate e assenze solo orarie)
  function motivoAssenza(pid, d, absences, locks) {
    if (locks && locks[pid] && (locks[pid].noDates || []).indexOf(d) >= 0) return "Vincolo data";
    var a = (absences || []).find(function (x) {
      return x.personId === pid && x.cmd !== "no" && x.cte !== "no" && x.tipo !== "orario" && x.dal <= d && d <= x.al;
    });
    return a ? a.tipo : null;
  }

  function isStepContiguous(prev, d, noFest) {
    return addDays(prev, 1) === d || (noFest !== false && isFest(addDays(prev, 1)) && addDays(prev, 2) === d);
  }

  // Spezza i giorni attivi del sottoperiodo nei blocchi contigui di almeno minConsec giorni in cui pid è disponibile
  function blocchiPersona(pid, p, activeDays, absences, locks, minConsec, noFest) {
    var minC = minConsec || 3, lk = locks && locks[pid];
    if (lk && lk.p && lk.p[p.id] === "no") return [];
    var runs = [], cur = [];
    activeDays.forEach(function (d) {
      if (!motivoAssenza(pid, d, absences, locks)) {
        if (cur.length && !isStepContiguous(cur[cur.length - 1], d, noFest)) {
          if (cur.length >= minC) runs.push(cur);
          cur = [];
        }
        cur.push(d);
      } else {
        if (cur.length >= minC) runs.push(cur);
        cur = [];
      }
    });
    if (cur.length >= minC) runs.push(cur);
    return runs;
  }

  // Conteggi e classifica CFI:
  // mode = "days" (giorni assoluti, a parità chi ha più weekend) | "pts" (peso D.P.R. 56/2022: sab/dom = 2x feriale)
  function classificaCfi(people, cfi, mode, includePlan) {
    cfi = cfi || {};
    var plan = includePlan && cfi.plan ? cfi.plan : null;
    var pPeriods = (plan && plan.periods) || [];
    var pDal = pPeriods.length ? pPeriods[0].dal : plan && plan.dal;
    var pAl = pPeriods.length ? pPeriods[pPeriods.length - 1].al : plan && plan.al;
    var planMap = {};
    if (plan && plan.assign) {
      Object.keys(plan.assign).forEach(function (pidPer) {
        var m = plan.assign[pidPer] || {};
        Object.keys(m).forEach(function (uid) {
          (m[uid] || []).forEach(function (d) { (planMap[uid] = planMap[uid] || {})[d] = true; });
        });
      });
    }
    var list = (people || []).map(function (p) {
      var rawDays = (cfi.days && cfi.days[p.id]) || [];
      var baseDays = pDal && pAl ? rawDays.filter(function (d) { return d < pDal || d > pAl; }) : rawDays.slice();
      var pDays = Object.keys(planMap[p.id] || {}).sort();
      var adj = (cfi.adj && cfi.adj[p.id]) || { fer: 0, we: 0 };
      var ferB = (adj.fer || 0) + baseDays.filter(function (d) { return !isWe(d); }).length;
      var weB = (adj.we || 0) + baseDays.filter(isWe).length;
      var ferP = pDays.filter(function (d) { return !isWe(d); }).length;
      var weP = pDays.filter(isWe).length;
      var fer = Math.max(0, ferB + ferP), we = Math.max(0, weB + weP);
      var tot = fer + we, pts = fer + 2 * we; // D.P.R. 56/2022: sab/dom pagati esattamente 2x il feriale
      return { id: p.id, p: p, fer: fer, we: we, tot: tot, pts: pts, baseTot: Math.max(0, ferB + weB), planTot: ferP + weP, planWe: weP };
    });
    var byPts = mode === "pts";
    list.sort(function (a, b) {
      return (byPts ? (b.pts - a.pts || b.we - a.we || b.tot - a.tot) : (b.tot - a.tot || b.we - a.we || b.pts - a.pts))
        || (a.p.cognome + " " + a.p.nome).localeCompare(b.p.cognome + " " + b.p.nome, "it");
    });
    list.forEach(function (x, i) {
      var prev = list[i - 1];
      x.rank = prev && prev.tot === x.tot && prev.we === x.we ? prev.rank : i + 1;
    });
    return list;
  }

  // Genera una bozza di distribuzione equa sui sottoperiodi del piano
  function generaBozza(plan, cfi, absences, people) {
    plan = plan || {}; cfi = cfi || {};
    var minC = +plan.minConsec > 0 ? +plan.minConsec : 3, noFest = plan.noFest !== false;
    var periods = (plan.periods && plan.periods.length) ? plan.periods : creaSottoperiodi(plan.dal, plan.al, plan.posti, plan.we, noFest);
    var poolSet = {};
    (plan.pool && plan.pool.length ? plan.pool : (people || []).map(function (p) { return p.id; })).forEach(function (id) { poolSet[id] = true; });
    var pool = (people || []).filter(function (p) { return poolSet[p.id]; });
    var locks = plan.locks || {}, rules = plan.rules || [], byPts = cfi.rankMode === "pts";

    // Contatori iniziali (escluso l'intervallo del piano)
    var baseRank = classificaCfi(pool, { days: cfi.days, adj: cfi.adj, plan: { periods: periods, assign: {} } }, cfi.rankMode, true);
    var st = {};
    baseRank.forEach(function (r) { st[r.id] = { tot: r.tot, we: r.we, pts: r.pts, turns: 0, lastIdx: -9 }; });

    var assign = {}, warnings = [];

    periods.forEach(function (per, idx) {
      var active = giorniAttivi(per, noFest), quota = +per.posti > 0 ? +per.posti : 8;
      assign[per.id] = {};
      if (active.length < minC) return;
      var occ = {};
      active.forEach(function (d) { occ[d] = 0; });

      var canFit = function (days) { return days.every(function (d) { return occ[d] < quota; }); };
      var put = function (pid, days) {
        assign[per.id][pid] = days.slice().sort();
        days.forEach(function (d) {
          occ[d]++;
          st[pid].tot++;
          if (isWe(d)) { st[pid].we++; st[pid].pts += 2; } else st[pid].pts++;
        });
        st[pid].turns++;
        st[pid].lastIdx = idx;
      };

      // Blocchi disponibili per ogni candidato nel sottoperiodo
      var candBlocks = {};
      pool.forEach(function (p) {
        var lk = locks[p.id] || {};
        if (lk.maxW != null && lk.maxW !== "" && st[p.id].turns >= +lk.maxW) { candBlocks[p.id] = []; return; }
        candBlocks[p.id] = blocchiPersona(p.id, per, active, absences, locks, minC);
      });

      var cmp = function (a, b) {
        var la = locks[a.id] || {}, lb = locks[b.id] || {};
        var needA = la.minW && st[a.id].turns < +la.minW ? 0 : 1;
        var needB = lb.minW && st[b.id] && st[b.id].turns < +lb.minW ? 0 : 1;
        if (needA !== needB) return needA - needB;
        if (per.we && st[a.id].we !== st[b.id].we) return st[a.id].we - st[b.id].we;
        var dScore = byPts
          ? (st[a.id].pts - st[b.id].pts || st[a.id].we - st[b.id].we || st[a.id].tot - st[b.id].tot)
          : (st[a.id].tot - st[b.id].tot || st[a.id].we - st[b.id].we || st[a.id].pts - st[b.id].pts);
        if (dScore !== 0) return dScore;
        var consA = st[a.id].lastIdx === idx - 1 ? 1 : 0, consB = st[b.id].lastIdx === idx - 1 ? 1 : 0;
        if (consA !== consB) return consA - consB;
        return (a.cognome + " " + a.nome).localeCompare(b.cognome + " " + b.nome, "it");
      };

      var pickBestBlock = function (pid) {
        var bs = (candBlocks[pid] || []).filter(canFit);
        if (!bs.length) return null;
        bs.sort(function (x, y) { return y.length - x.length; });
        return bs[0];
      };

      // 1. Vincoli "pin" (obbligatori nel sottoperiodo)
      pool.forEach(function (p) {
        var lk = locks[p.id];
        if (lk && lk.p && lk.p[per.id] === "pin" && !assign[per.id][p.id]) {
          var b = pickBestBlock(p.id);
          if (b) put(p.id, b);
          else warnings.push(per.label + ": " + p.cognome + " vincolato ma indisponibile o posti esauriti");
        }
      });

      // 2. Regole di gruppo (es. "almeno N tra [...] in ogni sottoperiodo")
      rules.forEach(function (r) {
        var pids = (r.pids || []).filter(function (id) { return poolSet[id]; }), minR = +r.min || 1;
        var count = pids.filter(function (id) { return !!assign[per.id][id]; }).length;
        while (count < minR) {
          var avail = pool.filter(function (p) { return pids.indexOf(p.id) >= 0 && !assign[per.id][p.id] && pickBestBlock(p.id); }).sort(cmp);
          if (!avail.length) { warnings.push(per.label + ": regola di gruppo non soddisfatta"); break; }
          put(avail[0].id, pickBestBlock(avail[0].id));
          count++;
        }
      });

      // 3. Candidati disponibili sull'intero sottoperiodo (blocco intero = active.length)
      while (active.every(function (d) { return occ[d] < quota; })) {
        var fullCands = pool.filter(function (p) {
          if (assign[per.id][p.id]) return false;
          var b = pickBestBlock(p.id);
          return b && b.length === active.length;
        }).sort(cmp);
        if (!fullCands.length) break;
        put(fullCands[0].id, active);
      }

      // 4. Completamento con blocchi parziali (>= minConsec giorni) senza mai sforare quota sui singoli giorni
      while (active.some(function (d) { return occ[d] < quota; })) {
        var partCands = pool.filter(function (p) { return !assign[per.id][p.id] && pickBestBlock(p.id); });
        if (!partCands.length) break;
        partCands.sort(function (a, b) {
          var ba = pickBestBlock(a.id), bb = pickBestBlock(b.id);
          return cmp(a, b) || (bb.length - ba.length);
        });
        put(partCands[0].id, pickBestBlock(partCands[0].id));
      }

      var minOcc = Math.min.apply(null, active.map(function (d) { return occ[d]; }));
      if (minOcc < quota) warnings.push(per.label + ": coperti " + minOcc + "/" + quota + " posti");
    });

    return { periods: periods, assign: assign, warnings: warnings };
  }

  // Trova i sostituti validi per rimpiazzare outPid su subDays nel sottoperiodo periodId senza sforare i posti
  function trovaSostituti(plan, cfi, absences, people, periodId, outPid, subDays) {
    var per = (plan.periods || []).find(function (x) { return x.id === periodId; });
    if (!per) return [];
    var minC = +plan.minConsec > 0 ? +plan.minConsec : 3, noFest = plan.noFest !== false;
    var active = giorniAttivi(per, noFest), curAssign = (plan.assign && plan.assign[periodId]) || {};
    var outDays = curAssign[outPid] || [];
    var targetDays = (subDays && subDays.length ? subDays : outDays).slice().sort();
    var keptDays = outDays.filter(function (d) { return targetDays.indexOf(d) < 0; });
    // Se chi cede mantiene dei giorni nel sottoperiodo, devono restare almeno minC consecutivi
    var keptOk = !keptDays.length || (keptDays.length >= minC && isContiguousIn(keptDays, active));
    var ranks = classificaCfi(people, cfi, cfi && cfi.rankMode, true);
    var rMap = {};
    ranks.forEach(function (r) { rMap[r.id] = r; });

    return (people || []).filter(function (p) {
      if (p.id === outPid) return false;
      if (plan.locks && plan.locks[p.id] && plan.locks[p.id].p && plan.locks[p.id].p[periodId] === "no") return false;
      var already = curAssign[p.id] || [];
      // Non deve essere già assegnato in nessuno dei targetDays
      if (targetDays.some(function (d) { return already.indexOf(d) >= 0; })) return false;
      // Deve essere libero da assenze in tutti i targetDays
      if (targetDays.some(function (d) { return !!motivoAssenza(p.id, d, absences, plan.locks); })) return false;
      var merged = already.concat(targetDays).sort();
      return merged.length >= minC && isContiguousIn(merged, active);
    }).map(function (p) {
      return { p: p, r: rMap[p.id] || { tot: 0, we: 0, pts: 0, rank: 99 }, keptOk: keptOk };
    }).sort(function (a, b) {
      return a.r.tot - b.r.tot || a.r.we - b.r.we || (a.p.cognome + " " + a.p.nome).localeCompare(b.p.cognome + " " + b.p.nome, "it");
    });
  }

  // Trova possibili scambi alla pari (swap) tra outPid in periodId e un'altra persona in un altro sottoperiodo
  function trovaScambi(plan, absences, people, periodId, outPid) {
    var periods = plan.periods || [], perA = periods.find(function (x) { return x.id === periodId; });
    if (!perA) return [];
    var assign = plan.assign || {}, daysA = (assign[periodId] && assign[periodId][outPid]) || [];
    if (!daysA.length) return [];
    var out = [];
    periods.forEach(function (perB) {
      if (perB.id === periodId) return;
      var mapB = assign[perB.id] || {};
      Object.keys(mapB).forEach(function (pidB) {
        if (pidB === outPid || (assign[periodId] && assign[periodId][pidB]) || mapB[outPid]) return;
        var daysB = mapB[pidB] || [];
        if (!daysB.length) return;
        if (plan.locks && plan.locks[pidB] && plan.locks[pidB].p && plan.locks[pidB].p[periodId] === "no") return;
        if (plan.locks && plan.locks[outPid] && plan.locks[outPid].p && plan.locks[outPid].p[perB.id] === "no") return;
        var okB_in_A = daysA.every(function (d) { return !motivoAssenza(pidB, d, absences, plan.locks); });
        var okA_in_B = daysB.every(function (d) { return !motivoAssenza(outPid, d, absences, plan.locks); });
        if (okB_in_A && okA_in_B) {
          var pObj = (people || []).find(function (x) { return x.id === pidB; });
          if (pObj) out.push({ periodId: perB.id, label: perB.label, p: pObj, days: daysB });
        }
      });
    });
    return out;
  }

  function isContiguousIn(sub, active, noFest) {
    if (!sub.length) return true;
    var s = sub.slice().sort();
    for (var i = 0; i < s.length; i++) {
      if (active && active.indexOf(s[i]) < 0) return false;
      if (i > 0 && !isStepContiguous(s[i - 1], s[i], noFest)) return false;
    }
    return true;
  }

  var api = {
    isWe: isWe,
    isFest: isFest,
    giorniAttivi: giorniAttivi,
    creaSottoperiodi: creaSottoperiodi,
    motivoAssenza: motivoAssenza,
    blocchiPersona: blocchiPersona,
    classificaCfi: classificaCfi,
    generaBozza: generaBozza,
    trovaSostituti: trovaSostituti,
    trovaScambi: trovaScambi,
    isContiguousIn: isContiguousIn
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else g.CFI = api;
})(typeof window !== "undefined" ? window : globalThis);
