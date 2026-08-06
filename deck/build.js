/* ============================================================
   SmartAttend — Product Overview Deck (pptxgenjs)
   Projector-optimized: large type, high contrast, concise copy.
============================================================ */
const pptxgen = require("pptxgenjs");
const React = require("react");
const ReactDOMServer = require("react-dom/server");
const sharp = require("sharp");
const FA = require("react-icons/fa");

// ── Palette ───────────────────────────────────────────────
const NAVY  = "0F1E3D";
const NAVY2 = "16294A";
const BG    = "F4F7FB";
const CARD  = "FFFFFF";
const INK   = "152238";   // near-black, strong contrast
const MUTED = "3F4D63";   // darkened for projector legibility
const ICEMUT= "DCE6F7";   // muted text on dark
const BRAND = "3B5BF0";   // indigo (slightly deeper for contrast)
const TEAL  = "0FB5A6";
const AMBER = "E8920C";
const VIOLET= "6D4DF2";
const ROSE  = "E23D58";
const ICE   = "EAF1FF";

const HEAD = "Trebuchet MS";
const BODY = "Calibri";

// ── Type scale (projector-friendly) ───────────────────────
const SZ = { kicker: 16, title: 36, cardH: 19, body: 16, bodySm: 15, lead: 18, stat: 50, statLbl: 17, footer: 11 };

const shadow = () => ({ type: "outer", color: "0F1E3D", blur: 10, offset: 3, angle: 90, opacity: 0.18 });
const softShadow = () => ({ type: "outer", color: "0F1E3D", blur: 7, offset: 2, angle: 90, opacity: 0.12 });

async function png(IconComponent, color = "FFFFFF", size = 256) {
  const svg = ReactDOMServer.renderToStaticMarkup(
    React.createElement(IconComponent, { color: "#" + color, size: String(size) })
  );
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

const pres = new pptxgen();
pres.defineLayout({ name: "W", width: 13.333, height: 7.5 });
pres.layout = "W";
pres.author = "SmartAttend";
pres.title = "SmartAttend — Product Overview";
const PW = 13.333;

function footer(slide, n, dark) {
  slide.addText([
    { text: "Smart", options: { bold: true, color: dark ? "FFFFFF" : INK } },
    { text: "Attend", options: { bold: true, color: TEAL } },
  ], { x: 0.55, y: 7.02, w: 3, h: 0.32, fontFace: HEAD, fontSize: SZ.footer, margin: 0, valign: "middle" });
  slide.addText(String(n).padStart(2, "0"), {
    x: PW - 1.05, y: 7.02, w: 0.5, h: 0.32, fontFace: BODY, fontSize: SZ.footer, color: dark ? "8FA3C8" : "9AA6B8", align: "right", valign: "middle", margin: 0,
  });
}
function kicker(slide, text, color = BRAND) {
  slide.addText(text.toUpperCase(), { x: 0.6, y: 0.5, w: 11, h: 0.36, fontFace: HEAD, fontSize: SZ.kicker, bold: true, color, charSpacing: 3, margin: 0 });
}
function title(slide, text) {
  slide.addText(text, { x: 0.6, y: 0.9, w: 12.1, h: 0.95, fontFace: HEAD, fontSize: SZ.title, bold: true, color: INK, margin: 0 });
}

// Card: icon-in-circle, heading (2-line room), short description
function featureCard(slide, x, y, w, h, icon, accent, heading, desc) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.1, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: softShadow() });
  slide.addShape(pres.shapes.OVAL, { x: x + 0.34, y: y + 0.34, w: 0.92, h: 0.92, fill: { color: accent } });
  slide.addImage({ data: icon, x: x + 0.34 + 0.24, y: y + 0.34 + 0.24, w: 0.44, h: 0.44 });
  slide.addText(heading, { x: x + 0.34, y: y + 1.42, w: w - 0.58, h: 0.86, fontFace: HEAD, fontSize: SZ.cardH, bold: true, color: INK, margin: 0, valign: "top", lineSpacingMultiple: 0.98 });
  slide.addText(desc, { x: x + 0.34, y: y + 2.32, w: w - 0.56, h: h - 2.5, fontFace: BODY, fontSize: SZ.body, color: MUTED, margin: 0, lineSpacingMultiple: 1.06, valign: "top" });
}

(async () => {
  const I = {
    userSlash: await png(FA.FaUserSlash), clip: await png(FA.FaClipboardList), eyeSlash: await png(FA.FaEyeSlash),
    money: await png(FA.FaMoneyBillWave), face: await png(FA.FaUserCheck), camera: await png(FA.FaCamera),
    pin: await png(FA.FaMapMarkerAlt), plane: await png(FA.FaPlaneDeparture), calCheck: await png(FA.FaCalendarCheck),
    wallet: await png(FA.FaWallet), sliders: await png(FA.FaSlidersH), sitemap: await png(FA.FaSitemap),
    chartLine: await png(FA.FaChartLine), robot: await png(FA.FaRobot), clock: await png(FA.FaRegClock),
    shield: await png(FA.FaShieldAlt), lock: await png(FA.FaLock), mobile: await png(FA.FaMobileAlt),
    globe: await png(FA.FaGlobe), bolt: await png(FA.FaBolt), layer: await png(FA.FaLayerGroup),
    thumb: await png(FA.FaThumbsUp), bell: await png(FA.FaBell), users: await png(FA.FaUsers),
    file: await png(FA.FaFileAlt), undo: await png(FA.FaUndo), gift: await png(FA.FaGift),
    arrow: await png(FA.FaArrowRight), gauge: await png(FA.FaTachometerAlt),
    chk: await png(FA.FaCheckCircle, "0FB5A6"),
  };

  // 1 — TITLE
  let s = pres.addSlide(); s.background = { color: NAVY };
  s.addShape(pres.shapes.OVAL, { x: 9.0, y: -1.6, w: 7.0, h: 7.0, fill: { color: "13294E" } });
  s.addShape(pres.shapes.OVAL, { x: 9.95, y: -0.6, w: 5.1, h: 5.1, fill: { color: "17315C" } });
  s.addShape(pres.shapes.OVAL, { x: 10.8, y: 0.3, w: 3.3, h: 3.3, fill: { color: BRAND } });
  s.addImage({ data: I.face, x: 11.85, y: 1.35, w: 1.2, h: 1.2 });
  s.addShape(pres.shapes.OVAL, { x: 9.7, y: 4.7, w: 1.7, h: 1.7, fill: { color: TEAL } });
  s.addImage({ data: I.pin, x: 10.3, y: 5.3, w: 0.5, h: 0.5 });
  s.addText([{ text: "Smart", options: { color: "FFFFFF" } }, { text: "Attend", options: { color: TEAL } }],
    { x: 0.75, y: 1.0, w: 8, h: 0.7, fontFace: HEAD, fontSize: 32, bold: true, margin: 0 });
  s.addText("Face-Verified Attendance &\nLeave Management, Done Right.",
    { x: 0.72, y: 1.95, w: 8.6, h: 2.1, fontFace: HEAD, fontSize: 40, bold: true, color: "FFFFFF", margin: 0, lineSpacingMultiple: 1.04 });
  s.addText("Capture who showed up, where and when — and manage every leave request and entitlement across your organization.",
    { x: 0.74, y: 4.25, w: 8.3, h: 1.2, fontFace: BODY, fontSize: SZ.lead, color: ICE, margin: 0, lineSpacingMultiple: 1.12 });
  const pills = ["Face Recognition", "Geofencing", "Leave Workflow", "Analytics"];
  let px = 0.74;
  pills.forEach((p) => {
    const w = 0.44 + p.length * 0.125;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: px, y: 5.75, w, h: 0.54, rectRadius: 0.27, fill: { color: NAVY2 }, line: { color: "2C467A", width: 1 } });
    s.addText(p, { x: px, y: 5.75, w, h: 0.54, fontFace: BODY, fontSize: 13.5, bold: true, color: ICE, align: "center", valign: "middle", margin: 0 });
    px += w + 0.24;
  });
  footer(s, 1, true);

  // 2 — PROBLEM
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "The Challenge", ROSE);
  title(s, "Attendance is easy to fake, hard to manage");
  const probs = [
    [I.userSlash, ROSE, "Buddy punching", "Staff clock in for absent colleagues. Cards and paper can't prove who was really there."],
    [I.clip, AMBER, "Manual registers", "Paper sheets and spreadsheets are slow, error-prone and impossible to audit."],
    [I.eyeSlash, VIOLET, "No live visibility", "Managers can't see who's in, late, on leave or off-site until it's too late."],
    [I.money, BRAND, "Payroll errors", "Untracked balances and missed clock-outs quietly distort payroll."],
  ];
  let cw = 2.93, gap = 0.18;
  probs.forEach((p, i) => featureCard(s, 0.6 + i * (cw + gap), 2.1, cw, 4.35, p[0], p[1], p[2], p[3]));
  footer(s, 2);

  // 3 — SOLUTION (dark)
  s = pres.addSlide(); s.background = { color: NAVY };
  s.addText("ONE SYSTEM, END TO END", { x: 0.7, y: 0.65, w: 11, h: 0.36, fontFace: HEAD, fontSize: SZ.kicker, bold: true, color: TEAL, charSpacing: 3, margin: 0 });
  s.addText("Everything attendance & leave needs", { x: 0.7, y: 1.05, w: 12, h: 0.95, fontFace: HEAD, fontSize: SZ.title, bold: true, color: "FFFFFF", margin: 0 });
  const flow = [
    [I.camera, BRAND, "Capture", "Face + GPS verified clock in / out"],
    [I.sitemap, TEAL, "Approve", "Multi-level leave & request flow"],
    [I.gauge, VIOLET, "Track", "Live balances & exceptions"],
    [I.chartLine, AMBER, "Report", "Dashboards & exports"],
  ];
  const fw = 2.95;
  flow.forEach((f, i) => {
    const x = 0.7 + i * (fw + 0.18);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 2.55, w: fw, h: 3.0, rectRadius: 0.11, fill: { color: NAVY2 }, line: { color: "27406E", width: 1 } });
    s.addShape(pres.shapes.OVAL, { x: x + 0.36, y: 2.92, w: 0.95, h: 0.95, fill: { color: f[1] } });
    s.addImage({ data: f[0], x: x + 0.36 + 0.26, y: 2.92 + 0.26, w: 0.43, h: 0.43 });
    s.addText(`${i + 1}. ${f[2]}`, { x: x + 0.36, y: 4.05, w: fw - 0.6, h: 0.5, fontFace: HEAD, fontSize: 21, bold: true, color: "FFFFFF", margin: 0 });
    s.addText(f[3], { x: x + 0.36, y: 4.6, w: fw - 0.62, h: 0.85, fontFace: BODY, fontSize: SZ.bodySm, color: ICEMUT, margin: 0, lineSpacingMultiple: 1.06 });
    if (i < 3) s.addImage({ data: I.arrow, x: x + fw + 0.0, y: 3.95, w: 0.18, h: 0.18 });
  });
  s.addText("Web dashboard · Progressive Web App · Android app — same data, everywhere.",
    { x: 0.7, y: 6.0, w: 12, h: 0.5, fontFace: BODY, fontSize: SZ.lead, italic: true, color: TEAL, margin: 0 });
  footer(s, 3, true);

  // 4 — FACE
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Feature 01");
  title(s, "Face-recognition clock in & out");
  s.addText("Attendance is recorded only when a real, live face match is confirmed on the device — there is no photo-only shortcut.",
    { x: 0.6, y: 1.85, w: 6.1, h: 1.2, fontFace: BODY, fontSize: SZ.lead, color: MUTED, margin: 0, lineSpacingMultiple: 1.14 });
  const facePts = [
    ["On-device face matching", "Fast and private — no images stored to clock in."],
    ["Threshold enforced", "A match must clear the security score to count."],
    ["No buddy punching", "Nobody can clock in for someone who isn't there."],
    ["Any camera", "Phone, tablet or laptop — register and verify."],
  ];
  facePts.forEach((p, i) => {
    const y = 3.25 + i * 0.92;
    s.addImage({ data: I.chk, x: 0.62, y: y + 0.04, w: 0.36, h: 0.36 });
    s.addText(p[0], { x: 1.12, y, w: 5.5, h: 0.38, fontFace: HEAD, fontSize: 17, bold: true, color: INK, margin: 0 });
    s.addText(p[1], { x: 1.12, y: y + 0.39, w: 5.4, h: 0.42, fontFace: BODY, fontSize: SZ.bodySm, color: MUTED, margin: 0 });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 7.15, y: 1.85, w: 5.55, h: 4.85, rectRadius: 0.13, fill: { color: NAVY }, shadow: shadow() });
  s.addShape(pres.shapes.OVAL, { x: 8.82, y: 2.35, w: 2.2, h: 2.2, fill: { color: NAVY2 }, line: { color: BRAND, width: 4 } });
  s.addImage({ data: I.face, x: 9.5, y: 3.03, w: 0.95, h: 0.95 });
  s.addText("VERIFYING FACE…", { x: 7.15, y: 4.72, w: 5.55, h: 0.36, align: "center", fontFace: HEAD, fontSize: 15, bold: true, color: TEAL, charSpacing: 2, margin: 0 });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 8.55, y: 5.15, w: 2.75, h: 0.6, rectRadius: 0.3, fill: { color: "12284B" }, line: { color: "2C467A", width: 1 } });
  s.addText("Match  0.91", { x: 8.55, y: 5.15, w: 2.75, h: 0.6, align: "center", valign: "middle", fontFace: BODY, fontSize: 16, bold: true, color: "FFFFFF", margin: 0 });
  s.addText("Match must clear the set threshold — photo bypass removed", { x: 7.35, y: 5.95, w: 5.15, h: 0.65, align: "center", fontFace: BODY, fontSize: 13.5, italic: true, color: ICE, margin: 0, lineSpacingMultiple: 1.05 });
  footer(s, 4);

  // 5 — GEOFENCE
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Feature 02", TEAL);
  title(s, "Location-aware: geofencing & field work");
  const geo = [
    [I.pin, TEAL, "Geofenced clock-in", "Allowed only inside the office radius — verified on the server, never trusted from the device."],
    [I.globe, BRAND, "Field-work approvals", "Off-site staff get temporary, HR-approved permission to clock in beyond the geofence."],
    [I.shield, VIOLET, "Address on record", "Every clock event stores its address and accuracy — off-site work stays transparent."],
  ];
  geo.forEach((g, i) => featureCard(s, 0.6 + i * (3.97 + 0.16), 2.15, 3.97, 4.3, g[0], g[1], g[2], g[3]));
  footer(s, 5);

  // 6 — LEAVE WORKFLOW
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Feature 03", VIOLET);
  title(s, "Leave requests with multi-level approval");
  s.addText("Requests route to the right people automatically, with mandatory comments on rejection and a clean trail at every step.",
    { x: 0.6, y: 1.85, w: 12, h: 0.6, fontFace: BODY, fontSize: SZ.lead, color: MUTED, margin: 0, lineSpacingMultiple: 1.1 });
  const steps = [["Employee", "Submits request", BRAND], ["Supervisor", "Approve · Reject · Return", TEAL], ["HR / Admin", "Final approval", VIOLET], ["Recorded", "Balance + calendar set", AMBER]];
  const sw = 2.95;
  steps.forEach((st, i) => {
    const x = 0.6 + i * (sw + 0.18);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 2.75, w: sw, h: 1.65, rectRadius: 0.1, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: softShadow() });
    s.addShape(pres.shapes.RECTANGLE, { x, y: 2.75, w: 0.12, h: 1.65, fill: { color: st[2] } });
    s.addText(`STEP ${i + 1}`, { x: x + 0.32, y: 2.92, w: sw - 0.5, h: 0.3, fontFace: HEAD, fontSize: 12, bold: true, color: st[2], charSpacing: 2, margin: 0 });
    s.addText(st[0], { x: x + 0.32, y: 3.24, w: sw - 0.5, h: 0.45, fontFace: HEAD, fontSize: 19, bold: true, color: INK, margin: 0 });
    s.addText(st[1], { x: x + 0.32, y: 3.72, w: sw - 0.5, h: 0.55, fontFace: BODY, fontSize: 14, color: MUTED, margin: 0, lineSpacingMultiple: 1.0 });
    if (i < 3) s.addImage({ data: I.arrow, x: x + sw + 0.0, y: 3.45, w: 0.18, h: 0.18 });
  });
  const lh = [
    [I.calCheck, TEAL, "Weekends & holidays excluded", "Counts only real working days."],
    [I.file, BRAND, "Supporting documents", "Attach evidence; HR reviews in-line."],
    [I.users, VIOLET, "HR & team self-service", "Supervisors action their team queue."],
  ];
  lh.forEach((h, i) => {
    const x = 0.6 + i * (3.97 + 0.16);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 4.65, w: 3.97, h: 1.85, rectRadius: 0.1, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: softShadow() });
    s.addShape(pres.shapes.OVAL, { x: x + 0.32, y: 4.95, w: 0.72, h: 0.72, fill: { color: h[1] } });
    s.addImage({ data: h[0], x: x + 0.32 + 0.19, y: 4.95 + 0.19, w: 0.34, h: 0.34 });
    s.addText(h[2], { x: x + 1.2, y: 4.95, w: 2.6, h: 0.72, fontFace: HEAD, fontSize: 15.5, bold: true, color: INK, margin: 0, valign: "middle", lineSpacingMultiple: 0.95 });
    s.addText(h[3], { x: x + 0.32, y: 5.78, w: 3.4, h: 0.6, fontFace: BODY, fontSize: 14, color: MUTED, margin: 0, lineSpacingMultiple: 1.04 });
  });
  footer(s, 6);

  // 7 — ENTITLEMENT
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Feature 04", BRAND);
  title(s, "Leave entitlement management");
  s.addText("Give every employee a clearly defined allowance — and let HR manage it with confidence.",
    { x: 0.6, y: 1.85, w: 12, h: 0.5, fontFace: BODY, fontSize: SZ.lead, color: MUTED, margin: 0 });
  const ent = [
    [I.sliders, BRAND, "Per-employee allowances", "Set Annual, Sick, Casual & Emergency days, adjust anytime."],
    [I.wallet, TEAL, "Live balance tracking", "Allocated, used and remaining update as leave is approved."],
    [I.layer, VIOLET, "Bulk & validation", "Apply by department or role; requests can't exceed balance."],
    [I.undo, AMBER, "Year reset (Jan–Feb)", "Roll into the new leave year — no spreadsheets."],
  ];
  ent.forEach((e, i) => featureCard(s, 0.6 + i * (2.93 + 0.18), 2.5, 2.93, 4.0, e[0], e[1], e[2], e[3]));
  footer(s, 7);

  // 8 — SMART WORKFLOWS
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Feature 05", AMBER);
  title(s, "Smart day-to-day workflows");
  const wf = [
    [I.clock, AMBER, "Early clock-out requests", "Leaving early needs HR approval before clock-out is allowed."],
    [I.undo, BRAND, "Attendance corrections", "Forgot to clock in or out? Submit a correction for HR to apply."],
    [I.bell, TEAL, "Incomplete, not absent", "Clocked in but never out is flagged 'Incomplete' — not absent."],
    [I.calCheck, VIOLET, "Always ready next day", "Yesterday's miss never blocks today; a banner nudges a fix."],
  ];
  wf.forEach((w, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.6 + col * (6.05 + 0.2), y = 2.15 + row * (2.3 + 0.18);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 6.05, h: 2.3, rectRadius: 0.11, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: softShadow() });
    s.addShape(pres.shapes.OVAL, { x: x + 0.36, y: y + 0.36, w: 0.98, h: 0.98, fill: { color: w[1] } });
    s.addImage({ data: w[0], x: x + 0.36 + 0.27, y: y + 0.36 + 0.27, w: 0.44, h: 0.44 });
    s.addText(w[2], { x: x + 1.6, y: y + 0.42, w: 4.2, h: 0.85, fontFace: HEAD, fontSize: 19, bold: true, color: INK, margin: 0, valign: "middle", lineSpacingMultiple: 0.96 });
    s.addText(w[3], { x: x + 1.6, y: y + 1.32, w: 4.25, h: 0.85, fontFace: BODY, fontSize: SZ.body, color: MUTED, margin: 0, lineSpacingMultiple: 1.06 });
  });
  footer(s, 8);

  // 9 — ANALYTICS
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Feature 06", TEAL);
  title(s, "Dashboards, analytics & reports");
  const an = [
    ["Live attendance dashboard", "Present, late, absent, on-leave at a glance."],
    ["Trends & breakdowns", "30-day trend, plus department and branch."],
    ["Exception & leave reports", "Missing clock-outs, lateness, full leave usage."],
    ["Export anywhere", "CSV, Excel and print-ready PDF."],
  ];
  an.forEach((p, i) => {
    const y = 2.2 + i * 1.08;
    s.addImage({ data: I.chk, x: 0.62, y: y + 0.03, w: 0.36, h: 0.36 });
    s.addText(p[0], { x: 1.12, y, w: 5.3, h: 0.38, fontFace: HEAD, fontSize: 17.5, bold: true, color: INK, margin: 0 });
    s.addText(p[1], { x: 1.12, y: y + 0.4, w: 5.3, h: 0.45, fontFace: BODY, fontSize: SZ.bodySm, color: MUTED, margin: 0 });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 7.0, y: 2.0, w: 5.7, h: 4.65, rectRadius: 0.13, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: shadow() });
  s.addText("Weekly Attendance Trend", { x: 7.35, y: 2.25, w: 5, h: 0.4, fontFace: HEAD, fontSize: 16, bold: true, color: INK, margin: 0 });
  s.addChart(pres.charts.LINE, [
    { name: "Present", labels: ["Mon", "Tue", "Wed", "Thu", "Fri"], values: [42, 45, 41, 47, 44] },
    { name: "Late", labels: ["Mon", "Tue", "Wed", "Thu", "Fri"], values: [4, 3, 6, 2, 3] },
    { name: "Absent", labels: ["Mon", "Tue", "Wed", "Thu", "Fri"], values: [3, 2, 2, 1, 3] },
  ], {
    x: 7.15, y: 2.7, w: 5.4, h: 2.3, chartColors: [TEAL, AMBER, ROSE], lineSize: 3, lineSmooth: true,
    showLegend: true, legendPos: "b", legendFontSize: 11, legendColor: MUTED,
    catAxisLabelColor: MUTED, valAxisLabelColor: MUTED, catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
    valGridLine: { color: "EAEFF6", size: 0.5 }, catGridLine: { style: "none" }, valAxisMinVal: 0,
  });
  const ms = [["96%", "Attendance", TEAL], ["3", "Late today", AMBER], ["12", "On leave", BRAND]];
  ms.forEach((m, i) => {
    const x = 7.22 + i * 1.8;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 5.25, w: 1.65, h: 1.1, rectRadius: 0.09, fill: { color: BG }, line: { color: "E3E9F2", width: 1 } });
    s.addText(m[0], { x, y: 5.34, w: 1.65, h: 0.55, align: "center", fontFace: HEAD, fontSize: 25, bold: true, color: m[2], margin: 0 });
    s.addText(m[1], { x, y: 5.92, w: 1.65, h: 0.36, align: "center", fontFace: BODY, fontSize: 12, color: MUTED, margin: 0 });
  });
  footer(s, 9);

  // 10 — AUTOMATION (dark)
  s = pres.addSlide(); s.background = { color: NAVY };
  s.addText("AUTOMATION", { x: 0.7, y: 0.6, w: 11, h: 0.36, fontFace: HEAD, fontSize: SZ.kicker, bold: true, color: TEAL, charSpacing: 3, margin: 0 });
  s.addText("It runs itself in the background", { x: 0.7, y: 1.0, w: 12, h: 0.95, fontFace: HEAD, fontSize: SZ.title, bold: true, color: "FFFFFF", margin: 0 });
  const auto = [
    [I.robot, BRAND, "Auto-mark absent", "Flags no-shows after the working day ends — automatically."],
    [I.bell, TEAL, "Smart reminders", "Nudges staff who haven't clocked in or out."],
    [I.gift, VIOLET, "Birthday alerts", "HR is notified of staff birthdays by app and email."],
    [I.undo, AMBER, "Annual leave reset", "Balances roll into the new year on their own."],
  ];
  auto.forEach((a, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.7 + col * (6.05 + 0.2), y = 2.2 + row * (2.2 + 0.18);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 6.05, h: 2.2, rectRadius: 0.11, fill: { color: NAVY2 }, line: { color: "27406E", width: 1 } });
    s.addShape(pres.shapes.OVAL, { x: x + 0.36, y: y + 0.36, w: 0.95, h: 0.95, fill: { color: a[1] } });
    s.addImage({ data: a[0], x: x + 0.36 + 0.26, y: y + 0.36 + 0.26, w: 0.43, h: 0.43 });
    s.addText(a[2], { x: x + 1.55, y: y + 0.4, w: 4.3, h: 0.8, fontFace: HEAD, fontSize: 19, bold: true, color: "FFFFFF", margin: 0, valign: "middle", lineSpacingMultiple: 0.96 });
    s.addText(a[3], { x: x + 1.55, y: y + 1.22, w: 4.35, h: 0.85, fontFace: BODY, fontSize: SZ.bodySm, color: ICEMUT, margin: 0, lineSpacingMultiple: 1.05 });
  });
  footer(s, 10, true);

  // 11 — SECURITY
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Built-in", ROSE);
  title(s, "Security & reliability you can trust");
  const sec = [
    [I.lock, BRAND, "Hardened auth", "JWT sessions, bcrypt, forced reset, rate-limiting."],
    [I.shield, TEAL, "Server-side checks", "Face, geofence & identity validated on the server."],
    [I.file, VIOLET, "Full audit trail", "Every approval and change is logged."],
    [I.chk, AMBER, "Consistent data", "Atomic approvals — no double-approvals."],
    [I.users, ROSE, "Role-based access", "Each role sees exactly what it should."],
    [I.globe, "0E9E92", "Multi-tenant", "Every record scoped to its organization."],
  ];
  sec.forEach((p, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 0.6 + col * (3.97 + 0.16), y = 2.15 + row * (2.3 + 0.18);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 3.97, h: 2.3, rectRadius: 0.1, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: softShadow() });
    s.addShape(pres.shapes.OVAL, { x: x + 0.32, y: y + 0.34, w: 0.8, h: 0.8, fill: { color: p[1] } });
    s.addImage({ data: p[0], x: x + 0.32 + 0.22, y: y + 0.34 + 0.22, w: 0.36, h: 0.36 });
    s.addText(p[2], { x: x + 1.28, y: y + 0.42, w: 2.5, h: 0.66, fontFace: HEAD, fontSize: 17, bold: true, color: INK, margin: 0, valign: "middle", lineSpacingMultiple: 0.95 });
    s.addText(p[3], { x: x + 0.32, y: y + 1.32, w: 3.4, h: 0.85, fontFace: BODY, fontSize: SZ.bodySm, color: MUTED, margin: 0, lineSpacingMultiple: 1.05 });
  });
  footer(s, 11);

  // 12 — ACCESS
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "Anywhere access", TEAL);
  title(s, "Web, installable PWA & Android app");
  const acc = [
    [I.globe, BRAND, "Web dashboard", "Full HR & admin control in any browser — nothing to install."],
    [I.gauge, TEAL, "Installable PWA", "Add to home screen; fast face pre-warm for quick clock-in."],
    [I.mobile, VIOLET, "Android app", "Native-feel app over secure HTTPS with on-device face match."],
  ];
  acc.forEach((a, i) => featureCard(s, 0.6 + i * (3.97 + 0.16), 2.15, 3.97, 3.6, a[0], a[1], a[2], a[3]));
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 6.0, w: 12.13, h: 0.92, rectRadius: 0.11, fill: { color: NAVY } });
  const strip = ["Same data everywhere", "Real-time sync", "Secure HTTPS", "Private CA bundled"];
  strip.forEach((t, i) => {
    const x = 0.95 + i * 3.0;
    s.addImage({ data: I.chk, x, y: 6.29, w: 0.34, h: 0.34 });
    s.addText(t, { x: x + 0.44, y: 6.22, w: 2.55, h: 0.48, fontFace: BODY, fontSize: 14, bold: true, color: "FFFFFF", valign: "middle", margin: 0 });
  });
  footer(s, 12);

  // 13 — PAYOFF
  s = pres.addSlide(); s.background = { color: BG };
  kicker(s, "The Payoff", AMBER);
  title(s, "What your organization gains");
  const stats = [
    ["100%", "verified presence", "Face + location proof ends buddy punching.", BRAND, I.thumb],
    ["0", "paper registers", "Manual sheets fully replaced and auditable.", TEAL, I.bolt],
    ["1", "source of truth", "Attendance, leave & balances — payroll-ready.", VIOLET, I.layer],
    ["24/7", "visibility", "Live dashboards and automated reports.", AMBER, I.chartLine],
  ];
  stats.forEach((st, i) => {
    const x = 0.6 + i * (2.93 + 0.18), y = 2.15;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 2.93, h: 4.35, rectRadius: 0.11, fill: { color: CARD }, line: { color: "E3E9F2", width: 1 }, shadow: softShadow() });
    s.addShape(pres.shapes.RECTANGLE, { x, y, w: 2.93, h: 0.16, fill: { color: st[3] } });
    s.addShape(pres.shapes.OVAL, { x: x + 0.34, y: y + 0.5, w: 0.8, h: 0.8, fill: { color: st[3] } });
    s.addImage({ data: st[4], x: x + 0.34 + 0.22, y: y + 0.5 + 0.22, w: 0.36, h: 0.36 });
    s.addText(st[0], { x: x + 0.3, y: y + 1.45, w: 2.4, h: 1.0, fontFace: HEAD, fontSize: SZ.stat, bold: true, color: st[3], margin: 0 });
    s.addText(st[1], { x: x + 0.34, y: y + 2.5, w: 2.45, h: 0.42, fontFace: HEAD, fontSize: SZ.statLbl, bold: true, color: INK, margin: 0 });
    s.addText(st[2], { x: x + 0.34, y: y + 2.98, w: 2.4, h: 1.25, fontFace: BODY, fontSize: SZ.bodySm, color: MUTED, margin: 0, lineSpacingMultiple: 1.08 });
  });
  footer(s, 13);

  // 14 — CLOSING (dark)
  s = pres.addSlide(); s.background = { color: NAVY };
  s.addShape(pres.shapes.OVAL, { x: -1.6, y: 4.3, w: 5.6, h: 5.6, fill: { color: "13294E" } });
  s.addShape(pres.shapes.OVAL, { x: 10.4, y: -2.2, w: 5.3, h: 5.3, fill: { color: "13294E" } });
  s.addText([{ text: "Smart", options: { color: "FFFFFF" } }, { text: "Attend", options: { color: TEAL } }],
    { x: 0.9, y: 1.55, w: 8, h: 0.6, fontFace: HEAD, fontSize: 26, bold: true, margin: 0 });
  s.addText("Attendance you can trust.\nLeave you can manage.",
    { x: 0.85, y: 2.4, w: 11.6, h: 2.0, fontFace: HEAD, fontSize: 46, bold: true, color: "FFFFFF", margin: 0, lineSpacingMultiple: 1.03 });
  s.addText("Face-verified attendance, geofencing and full leave-entitlement management — across web, PWA and mobile.",
    { x: 0.88, y: 4.5, w: 10.2, h: 1.0, fontFace: BODY, fontSize: SZ.lead, color: ICE, margin: 0, lineSpacingMultiple: 1.14 });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.9, y: 5.7, w: 3.3, h: 0.78, rectRadius: 0.39, fill: { color: TEAL } });
  s.addText("Get started today", { x: 0.9, y: 5.7, w: 3.3, h: 0.78, align: "center", valign: "middle", fontFace: HEAD, fontSize: 17, bold: true, color: NAVY, margin: 0 });
  s.addText("smarterattend.com", { x: 4.45, y: 5.7, w: 4, h: 0.78, valign: "middle", fontFace: BODY, fontSize: 16, color: ICE, margin: 0 });
  footer(s, 14, true);

  await pres.writeFile({ fileName: "SmartAttend-Overview-v2.pptx" });
  console.log("WROTE SmartAttend-Overview-v2.pptx");
})();
