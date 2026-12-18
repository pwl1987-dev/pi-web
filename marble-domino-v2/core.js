'use strict';
/* 弹珠多米诺 v2 — 仿真核心。Node 与浏览器共用。
 * 单位: mm / ms / 相对质量。y 向下为正。
 * 因果链(全部为真实接触与重力静平衡, 无定时脚本/无预设动画):
 *   球(高 h0 势能) → 滚下斜坡 → 落入跷跷板左盘(空载时右端低、插栓低、栓住门闩)
 *   → 左盘被压下沉, 右端顶杆把插栓顶出(真实接触抬升, 栓底越过低栓位)
 *   → 活门自重经斜面承托把闩向右拖出插栓 → 活门失去承托坠入闸坑、顶面埋平
 *   → 坡面小车被活门挡住 → 此刻放行, 小车下坡加速 → 鼻柱撞倒1号牌
 *   → 2..12 连锁 → 12号牌尖推敲锤摆 → 锤臂撞铃壳 → 铃事件(UI 翻指示牌)。
 * 能量来源: 仅初始重力势能(球 h0; 小车被活门蓄能在坡顶; 活门悬挂蓄能)。
 * CONFIG 一次冻结; 9格/干预只改 heightScale/spacingScale/gScale 与干预件。
 */
(function(root, factory){
  var M = (typeof Matter !== 'undefined') ? Matter : require('./vendor/matter.min.js');
  var api = factory(M);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.PMD = api;
})(typeof self !== 'undefined' ? self : this, function(Matter){

var STEPS_PER_S = 240, DT_MS = 1000 / STEPS_PER_S;
var DEG = Math.PI / 180;

var CONFIG = {
  g: 9810,
  h0nom: 276,
  iterations: { pos: 12, vel: 8, con: 4 },
  tolMinor: 0.6, tolSevere: 2.5,
  fall: { deg: 60, hold: 0.20 },
  settle: { vLin: 6, vAng: 0.02, t: 0.6 },
  mat: {
    ball:    { density: 0.0030, friction: 0.02, frictionStatic: 0.05, restitution: 0.05, frictionAir: 0.0002 },
    seesaw:  { density: 0.0002, friction: 0.05, frictionStatic: 0.10, restitution: 0, frictionAir: 0.0005 },
    bolt:    { density: 0.0005, friction: 0.02, frictionStatic: 0.05, restitution: 0, frictionAir: 0.0004 },
    door:    { density: 0.0008, friction: 0.12, frictionStatic: 0.30, restitution: 0, frictionAir: 0.0005 },
    cart:    { density: 0.0009, friction: 0.012, frictionStatic: 0.05, restitution: 0.05, frictionAir: 0.0003 },
    domino:  { density: 0.0006, friction: 0.30, frictionStatic: 0.55, restitution: 0.05, frictionAir: 0.0004 },
    hammer:  { density: 0.0008, friction: 0.1, frictionStatic: 0.3, restitution: 0.25, frictionAir: 0.0005 },
    clapper: { density: 0.0010, friction: 0.1, frictionStatic: 0.3, restitution: 0.3, frictionAir: 0.0004 },
    fixed:   { density: 0.01, friction: 0.5, frictionStatic: 1, restitution: 0 }
  },
  geo: {
    tableY: 24, baseY: 14, ballR: 11,
    ramp:  { x0: 8, y0: -410, x1: 226, y1: -88, thk: 12 },
    seesaw:{ plank: [154, 465, -71, -55], pivot: [285, -63],
             wallL: [154, 160, -85, -71], wallR: [232, 238, -78, -71],
             fulcrum: [276, 294, -66, -54],
             catchY: -82 },
    deckS: { x0: 280, x1: 462, y0: -83, y1: -67, pitL: 419, pitR: 429 },
    shelf:  [344, 416, -121, -113],
    bolt:   { x0: 350, x1: 452, y0: -128, y1: -121 },
    capSlope: [[418,-121],[430,-121],[430,-114],[418,-118]],
    pin:    { x0: 454, x1: 460, y0: -150, y1: -102 },
    door:   { x0: 420, x1: 428, y0: -114, y1: -70.4 },
    pitFloor: [415, 437, -27, -19],
    slope:  { x0: 462, y0: -67, x1: 644, y1: 18, recessX1: 520 },
    cart:   { w: 50, h: 22, noseW: 8, noseH: 46, restX: 394 },
    base:   { x0: 640, x1: 1180, y0: 14, y1: 80 },
    cartStopper: { x0: 689, x1: 697, y0: 8, y1: 14 },
    domino: { w: 6, h: 60, x1: 700, spacing: 42 },
    hammer:{ x0: 1225, x1: 1237, y0: -40, y1: 20, foot: [1225, 1268, 8, 14], hinge: [1231, -40],
             rodDrop: [1228, 1234, -120, -46], beam: [1225, 1294, -128, -120], pillar: [1282, 1294, -128, 24] },
    bell:  { top: [1248, 1280, -6, 2], wl: [1248, 1254, -6, 22], wr: [1274, 1280, -6, 22],
             bracket: [1280, 1282, -6, 2], pivot: [1264, -2], clapper: [1260, 1268, -2, 16] },
    barrier:{ x0: 540, x1: 556, y0: -140, y1: 30 },
    partition: { y0: -140, y1: 30, halfW: 3 }
  }
};

var G = CONFIG.geo;
function R(x0, x1, y0, y1, mat, name){
  var b = Matter.Bodies.rectangle((x0+x1)/2, (y0+y1)/2, x1-x0, y1-y0,
    { friction: mat.friction, frictionStatic: mat.frictionStatic, restitution: mat.restitution,
      density: mat.density, frictionAir: mat.frictionAir, label: name });
  return b;
}
// 由表面线段建厚板。顶点手工旋转 —— 事后赋 .angle 不会旋转顶点(实测陷阱)。
function slabFromSurface(ax, ay, bx, by, thk, name){
  var dx = bx-ax, dy = by-ay, L = Math.hypot(dx, dy);
  var ca = dx/L, sa = dy/L;
  var nbx = -dy/L, nby = dx/L;
  var cx = (ax+bx)/2 + nbx*thk/2, cy = (ay+by)/2 + nby*thk/2;
  var hx = L/2, hy = thk/2;
  var vs = [ {x:-hx,y:-hy},{x:hx,y:-hy},{x:hx,y:hy},{x:-hx,y:hy} ].map(function(v){
    return { x: cx + v.x*ca - v.y*sa, y: cy + v.x*sa + v.y*ca };
  });
  var b = Matter.Body.create({ vertices: vs, label: name, isStatic: true,
    friction: CONFIG.mat.fixed.friction, frictionStatic: CONFIG.mat.fixed.frictionStatic,
    restitution: CONFIG.mat.fixed.restitution });
  Matter.Body.setPosition(b, { x: cx, y: cy });
  return b;
}
function deckY(x){ var a = G.deckS; return a.y0 + (x-a.x0)*(a.y1-a.y0)/(a.x1-a.x0); }

function buildMachine(opt){
  opt = opt || {};
  var heightScale = opt.heightScale != null ? opt.heightScale : 1;
  var spacingScale = opt.spacingScale != null ? opt.spacingScale : 1;
  var gScale = opt.gScale != null ? opt.gScale : 1;

  var engine = Matter.Engine.create({
    positionIterations: CONFIG.iterations.pos, velocityIterations: CONFIG.iterations.vel,
    constraintIterations: CONFIG.iterations.con, enableSleeping: false
  });
  engine.gravity.y = 1;
  engine.gravity.scale = CONFIG.g * gScale * 1e-6;
  var world = engine.world;
  var FIX = CONFIG.mat.fixed;

  var statics = [], dyn = [];
  function addStatic(b){ b.isStatic = true; b._cat = 'structure'; statics.push(b); Matter.Composite.add(world, b); return b; }
  function addDyn(b, name){ b._name = name; dyn.push(b); Matter.Composite.add(world, b); return b; }

  var machine = {
    engine: engine, world: world, bodies: {}, statics: statics, dyn: dyn,
    step: 0, simTime: 0, contacts: [], rings: [],
    fallen: new Array(13).fill(false), fallenAt: new Array(13).fill(0), tiltHold: new Array(13).fill(0),
    evidence: {}, anomaliesOpen: {}, anomalies: [],
    ballArrived: false, ballArrivalT: -1,
    doorMaxTilt: 0, boltDX: 0, doorDY: 0, gateReleased: false,
    cartReachedZone: false, cartBlocked: false, blockedAt: -1,
    partitionContact: false, partitionContactT: -1,
    h0: CONFIG.h0nom * heightScale, gEff: CONFIG.g * gScale,
    spacingEff: G.domino.spacing * spacingScale,
    opt: opt
  };

  // ---------- 静态结构 ----------
  addStatic(R(-400, G.deckS.x0, G.tableY, 200, FIX, 'table-L'));
  addStatic(R(G.pitFloor[1], 1500, G.tableY, 200, FIX, 'table-R'));
  addStatic(R(G.pitFloor[0], G.pitFloor[1], G.pitFloor[2], G.pitFloor[3], FIX, 'gate-pit-floor'));
  addStatic(slabFromSurface(G.ramp.x0, G.ramp.y0, G.ramp.x1, G.ramp.y1, G.ramp.thk, 'ball-ramp'));
  addStatic(R(G.seesaw.fulcrum[0], G.seesaw.fulcrum[1], G.seesaw.fulcrum[2], G.seesaw.fulcrum[3], FIX, 'fulcrum'));
  var d = G.deckS;
  addStatic(slabFromSurface(d.x0, deckY(d.x0), d.pitL, deckY(d.pitL), 56, 'deck-left'));
  addStatic(slabFromSurface(d.pitR, deckY(d.pitR), d.x1, deckY(d.x1), 56, 'deck-right'));
  addStatic(slabFromSurface(G.slope.x0, G.slope.y0, G.slope.x1, G.slope.y1, 40, 'drop-ramp'));
  addStatic(R(G.shelf[0], G.shelf[1], G.shelf[2], G.shelf[3], FIX, 'bolt-shelf'));
  addStatic(R(G.base.x0, G.base.x1, G.base.y0, G.base.y1, FIX, 'base'));
  addStatic(R(G.cartStopper.x0, G.cartStopper.x1, G.cartStopper.y0, G.cartStopper.y1, FIX, 'cart-stopper'));
  var hm = G.hammer;
  addStatic(R(hm.pillar[0], hm.pillar[1], hm.pillar[2], hm.pillar[3], FIX, 'g-pillar'));
  addStatic(R(hm.beam[0], hm.beam[1], hm.beam[2], hm.beam[3], FIX, 'g-beam'));
  addStatic(R(hm.rodDrop[0], hm.rodDrop[1], hm.rodDrop[2], hm.rodDrop[3], FIX, 'g-drop'));

  var bl = G.bell;
  var bell = Matter.Body.create({ parts: [
      R(bl.top[0], bl.top[1], bl.top[2], bl.top[3], FIX, 'bell-top'),
      R(bl.wl[0], bl.wl[1], bl.wl[2], bl.wl[3], FIX, 'bell-wl'),
      R(bl.wr[0], bl.wr[1], bl.wr[2], bl.wr[3], FIX, 'bell-wr')
    ], density: FIX.density, label: 'bell' });
  bell.isStatic = true; bell._name = 'bell'; bell._cat = 'bell'; statics.push(bell); Matter.Composite.add(world, bell);
  addStatic(R(bl.bracket[0], bl.bracket[1], bl.bracket[2], bl.bracket[3], FIX, 'bell-bracket'));
  var clapper = R(bl.clapper[0], bl.clapper[1], bl.clapper[2], bl.clapper[3], CONFIG.mat.clapper, 'clapper');
  addDyn(clapper, 'clapper');
  Matter.Composite.add(world, Matter.Constraint.create({ pointA: { x: bl.pivot[0], y: bl.pivot[1] },
    bodyB: clapper, pointB: { x: 0, y: 9 }, stiffness: 1, length: 0 }));

  // ---------- 动态机构 ----------
  var s = G.seesaw;
  var rodX0 = 452, rodX1 = 462, rodTop = -102;
  var seesaw = Matter.Body.create({ parts: [
      R(s.plank[0], s.plank[1], s.plank[2], s.plank[3], CONFIG.mat.seesaw, 'plank'),
      R(s.wallL[0], s.wallL[1], s.wallL[2], s.wallL[3], CONFIG.mat.seesaw, 'wallL'),
      R(s.wallR[0], s.wallR[1], s.wallR[2], s.wallR[3], CONFIG.mat.seesaw, 'wallR'),
      R(rodX0, rodX1, rodTop, s.plank[2], CONFIG.mat.seesaw, 'lift-rod')
    ], friction: CONFIG.mat.seesaw.friction, frictionStatic: CONFIG.mat.seesaw.frictionStatic,
    density: CONFIG.mat.seesaw.density, label: 'seesaw' });
  addDyn(seesaw, 'seesaw');
  Matter.Composite.add(world, Matter.Constraint.create({ pointA: { x: s.pivot[0], y: s.pivot[1] },
    bodyB: seesaw, pointB: { x: seesaw.position.x - s.pivot[0], y: seesaw.position.y - s.pivot[1] },
    stiffness: 1, length: 0 }));
  if (opt.lockSeesaw) Matter.Body.setStatic(seesaw, true);

  var pin = R(G.pin.x0, G.pin.x1, G.pin.y0, G.pin.y1,
    { density: 0.0006, friction: 0.05, frictionStatic: 0.1, restitution: 0, frictionAir: 0.0005 }, 'pin');
  addDyn(pin, 'pin');

  var b0 = G.bolt;
  var bolt = Matter.Body.create({ parts: [
      R(b0.x0, b0.x1, b0.y0, b0.y1, CONFIG.mat.bolt, 'bolt-bar'),
      Matter.Bodies.fromVertices(0, 0, [G.capSlope.map(function(p){ return { x:p[0], y:p[1] }; })],
        Object.assign({}, CONFIG.mat.bolt, { label: 'bolt-cap' }))
    ], friction: CONFIG.mat.bolt.friction, frictionStatic: CONFIG.mat.bolt.frictionStatic,
    density: CONFIG.mat.bolt.density, label: 'bolt' });
  addDyn(bolt, 'bolt');

  var door = R(G.door.x0, G.door.x1, G.door.y0, G.door.y1, CONFIG.mat.door, 'door');
  addDyn(door, 'door');

  var c = G.cart;
  var cart = Matter.Body.create({ parts: [
      R(-c.w/2, c.w/2, -c.h/2, c.h/2, CONFIG.mat.cart, 'cartbody'),
      R(c.w/2, c.w/2 + c.noseW, -c.h/2 - c.noseH, -c.h/2, CONFIG.mat.cart, 'nose')
    ], friction: CONFIG.mat.cart.friction, frictionStatic: CONFIG.mat.cart.frictionStatic,
    restitution: CONFIG.mat.cart.restitution, density: CONFIG.mat.cart.density, label: 'cart' });
  (function(){
    var th = Math.atan2(G.deckS.y1 - G.deckS.y0, G.deckS.x1 - G.deckS.x0);
    Matter.Body.setAngle(cart, th);
    Matter.Body.setPosition(cart, { x: c.restX, y: deckY(c.restX) - c.h/2 - 1 });
  })();
  addDyn(cart, 'cart');

  var dominoes = [];
  var sp = G.domino.spacing * spacingScale;
  for (var k = 0; k < 12; k++){
    var db = Matter.Bodies.rectangle(G.domino.x1 + k*sp, G.baseY - G.domino.h/2, G.domino.w, G.domino.h,
      Object.assign({}, CONFIG.mat.domino, { label: 'd' + (k+1) }));
    db._k = k+1; addDyn(db, 'd' + (k+1)); dominoes.push(db);
  }
  var d12x = G.domino.x1 + 11*sp;
  var doff = d12x - (G.domino.x1 + 11*G.domino.spacing);

  var hammer = Matter.Body.create({ parts: [
      R(hm.x0 + doff, hm.x1 + doff, hm.y0, hm.y1, CONFIG.mat.hammer, 'hammer-arm'),
      R(hm.foot[0] + doff, hm.foot[1] + doff, hm.foot[2], hm.foot[3], CONFIG.mat.hammer, 'hammer-foot')
    ], friction: CONFIG.mat.hammer.friction, frictionStatic: CONFIG.mat.hammer.frictionStatic,
    restitution: CONFIG.mat.hammer.restitution, density: CONFIG.mat.hammer.density, label: 'hammer' });
  addDyn(hammer, 'hammer');
  Matter.Composite.add(world, Matter.Constraint.create({ pointA: { x: hm.hinge[0] + doff, y: hm.hinge[1] },
    bodyB: hammer, pointB: { x: -(hammer.position.x - hm.hinge[0] - doff), y: -(hammer.position.y - hm.hinge[1]) },
    stiffness: 1, length: 0 }));

  if (opt.barrier) addStatic(R(G.barrier.x0, G.barrier.x1, G.barrier.y0, G.barrier.y1, FIX, 'barrier'));
  if (opt.partitionK){
    var px = G.domino.x1 + (opt.partitionK - 0.5) * sp;
    addStatic(R(px - G.partition.halfW, px + G.partition.halfW, G.partition.y0, G.partition.y1, FIX, 'partition'));
    machine._partition = { k: opt.partitionK, x0: px - G.partition.halfW, x1: px + G.partition.halfW };
  }

  // 球: 在坡面线段上按 h0 选 spawn, 且离坡顶端 ≥40mm(避开顶点退化碰撞)
  (function(){
    var dx = G.ramp.x1-G.ramp.x0, dy = G.ramp.y1-G.ramp.y0, L = Math.hypot(dx,dy);
    var nx = dy/L, ny = -dx/L;
    var targetCY = s.catchY - CONFIG.h0nom * heightScale;
    var surfY = targetCY - ny*G.ballR;
    var t = (surfY - G.ramp.y0) / dy; t = Math.max(0, Math.min(1, t));
    var tmin = 40/L; if (t < tmin) t = tmin;
    var bx = G.ramp.x0 + dx*t + nx*G.ballR, by = G.ramp.y0 + dy*t + ny*G.ballR;
    machine.h0Actual = by - s.catchY;
    var ball = Matter.Bodies.circle(bx, by, G.ballR, Object.assign({}, CONFIG.mat.ball, { label: 'ball' }));
    addDyn(ball, 'ball');
  })();

  machine.bodies = { ball: find('ball'), seesaw: seesaw, pin: pin, bolt: bolt, door: door, cart: cart,
                     hammer: hammer, clapper: clapper, dominoes: dominoes };
  function find(n){ for (var i=0;i<dyn.length;i++) if (dyn[i]._name===n) return dyn[i]; }

  function nm(b){ return b._name || (b.label || 'static'); }
  function pairKey(a,b){ return a < b ? a+'|'+b : b+'|'+a; }
  function bodyOf(name){
    if (name === 'cart') return cart; if (name === 'hammer') return hammer;
    var m = /^d(\d+)$/.exec(name); if (m) return dominoes[+m[1]-1]; return null;
  }
  var nowMs = (typeof performance !== 'undefined' && performance.now) ? function(){ return performance.now(); } : function(){ return Date.now(); };

  Matter.Events.on(engine, 'collisionStart', function(ev){
    ev.pairs.forEach(function(p){
      var a = nm(p.bodyA), b = nm(p.bodyB);
      var sup = (p.collision && p.collision.supports && p.collision.supports[0]) || { x: 0, y: 0 };
      var dep = (p.collision && p.collision.depth) || 0;
      var vRel = Math.hypot(p.bodyA.velocity.x - p.bodyB.velocity.x, p.bodyA.velocity.y - p.bodyB.velocity.y);
      var rec = { step: machine.step, t: +machine.simTime.toFixed(4), a: a, b: b,
                  x: +sup.x.toFixed(1), y: +sup.y.toFixed(1), depth: +dep.toFixed(2), vRel: +vRel.toFixed(0) };
      machine.contacts.push(rec);

      var reD = /^d(\d+)$/;
      var ma = reD.exec(a), mb = reD.exec(b);
      var src = null, tgt = null;
      if ((a==='cart'&&mb)||(b==='cart'&&ma)){ tgt = ma?ma[0]:mb[0]; src = 'cart'; }
      else if (ma&&mb&&Math.abs(+ma[1]-+mb[1])===1){ tgt = +ma[1]>+mb[1]?ma[0]:mb[0]; src = tgt===ma[0]?mb[0]:ma[0]; }
      else if ((a==='d12'&&b==='hammer')||(b==='d12'&&a==='hammer')){ tgt='hammer'; src='d12'; }
      if (tgt){
        machine.evidence[tgt] = machine.evidence[tgt] || [];
        var tb = bodyOf(tgt), sb = bodyOf(src);
        machine.evidence[tgt].push({ src: src, step: machine.step, t: machine.simTime,
          vSrcBefore: +Math.hypot(sb.velocity.x, sb.velocity.y).toFixed(0),
          vTgtBefore: +Math.hypot(tb.velocity.x, tb.velocity.y).toFixed(0), transfer: null });
      }
      if ((a==='ball'&&b==='seesaw')||(b==='ball'&&a==='seesaw')){ if(!machine.ballArrived){ machine.ballArrived = true; machine.ballArrivalT = machine.simTime; } }
      if ((a==='barrier'||b==='barrier')&&(a==='cart'||b==='cart')){ machine.cartBlocked = true; machine.blockedAt = machine.simTime; }
      if (machine._partition){
        var dk = reD.exec(a==='partition'?b:(b==='partition'?a:null));
        if (dk && +dk[1]===machine._partition.k && !machine.partitionContact){ machine.partitionContact = true; machine.partitionContactT = machine.simTime; }
      }
      if ((a==='bell'&&(b==='hammer'||b==='clapper'))||(b==='bell'&&(a==='hammer'||a==='clapper'))){
        machine.rings.push({ step: machine.step, t: +machine.simTime.toFixed(4), wallMs: +nowMs().toFixed(1), by: a==='bell'?b:a });
      }
    });
  });

  function tiltDeg(body){
    var a = body.angle % (2*Math.PI);
    if (a > Math.PI) a -= 2*Math.PI; else if (a < -Math.PI) a += 2*Math.PI;
    return Math.abs(a)/DEG;
  }
  machine.tiltDeg = tiltDeg;

  var logNames = null, logCols = null, logN = 0;
  function record(){
    if (!logNames){ logNames = dyn.map(function(b){ return b._name; }); logCols = logNames.map(function(){ return []; }); }
    var o = logN*6;
    for (var i=0;i<dyn.length;i++){
      var b = dyn[i];
      logCols[i][o] = b.position.x; logCols[i][o+1] = b.position.y; logCols[i][o+2] = b.angle;
      logCols[i][o+3] = b.velocity.x; logCols[i][o+4] = b.velocity.y; logCols[i][o+5] = b.angularVelocity;
    }
    logN++;
  }

  var doorY0 = door.position.y, boltX0 = bolt.position.x;
  function step(){
    Matter.Engine.update(engine, DT_MS);
    machine.step++; machine.simTime += DT_MS/1000;

    for (var i=0;i<12;i++){
      var dd = dominoes[i], kk = i+1;
      if (!machine.fallen[kk]){
        if (tiltDeg(dd) > CONFIG.fall.deg){
          machine.tiltHold[kk] += DT_MS/1000;
          if (machine.tiltHold[kk] >= CONFIG.fall.hold){ machine.fallen[kk] = true; machine.fallenAt[kk] = +machine.simTime.toFixed(3); }
        } else machine.tiltHold[kk] = 0;
      }
    }
    for (var key in machine.evidence){
      machine.evidence[key].forEach(function(e){
        if (e.transfer === null && machine.simTime - e.t >= 0.1){
          var tb = bodyOf(key);
          var vAft = Math.hypot(tb.velocity.x, tb.velocity.y);
          e.vTgtAfter = +vAft.toFixed(0); e.omegaAfter = +Math.abs(tb.angularVelocity).toFixed(2);
          e.transfer = (vAft - e.vTgtBefore > 40) || (Math.abs(tb.angularVelocity) > 0.3);
        }
      });
    }
    machine.doorMaxTilt = Math.max(machine.doorMaxTilt, tiltDeg(door));
    machine.boltDX = Math.max(machine.boltDX, bolt.position.x - boltX0);
    machine.doorDY = Math.max(machine.doorDY, door.position.y - doorY0);
    machine.gateReleased = machine.boltDX > 8 || machine.doorDY > 20;
    if (!machine.cartReachedZone && cart.position.x > G.slope.recessX1 + 20) machine.cartReachedZone = true;

    var seen = {};
    var pairs = engine.pairs.list;
    for (var pi=0; pi<pairs.length; pi++){
      var pr = pairs[pi];
      if (!pr.isActive || !pr.collision || pr.collision.depth <= CONFIG.tolMinor) continue;
      var pk = pairKey(nm(pr.bodyA), nm(pr.bodyB));
      seen[pk] = 1;
      var an = machine.anomaliesOpen[pk];
      if (!an) an = machine.anomaliesOpen[pk] = { pair: pk, startStep: machine.step, t0: +machine.simTime.toFixed(3), t1: machine.simTime, maxDepth: 0 };
      an.t1 = machine.simTime; an.maxDepth = Math.max(an.maxDepth, pr.collision.depth);
    }
    for (var okk in machine.anomaliesOpen){
      if (!seen[okk]){ var a2 = machine.anomaliesOpen[okk]; a2.endStep = machine.step; a2.maxDepth = +a2.maxDepth.toFixed(2);
        machine.anomalies.push(a2); delete machine.anomaliesOpen[okk]; }
    }
    if (machine._partition && !machine._crossed){
      var pw = machine._partition;
      for (var q=0;q<dyn.length;q++){
        var p1 = dyn[q].position;
        if (dyn[q]._name && /^d\d+$/.test(dyn[q]._name) && p1.x > pw.x0 && p1.x < pw.x1 && p1.y < 24){ machine._crossed = true; break; }
      }
    }
    record();
  }
  machine.stepFn = step;

  machine.fallenCount = function(){ var n=0; for (var i=1;i<=12;i++) if (machine.fallen[i]) n++; return n; };
  machine.upstreamOK = function(){
    var e1 = machine.evidence['d1'] || [];
    return machine.ballArrived && machine.gateReleased && e1.some(function(x){ return x.src==='cart' && x.transfer; });
  };
  machine.chainOK = function(k){
    if (!machine.fallen[k]) return false;
    if (k === 1) return machine.upstreamOK();
    if (!machine.chainOK(k-1)) return false;
    var e = machine.evidence['d'+k] || [];
    return e.some(function(x){ return x.src === 'd'+(k-1) && x.transfer; });
  };
  machine.lastSupportedLabel = function(){
    var last = 0;
    for (var i=1;i<=12;i++) if (machine.chainOK(i)) last = i;
    if (!last) return machine.ballArrived ? (machine.gateReleased?'小球/闸机构(未见有效撞牌)':'球已到跷跷板,闸未开') : '球未达跷跷板';
    return (last===1?'小车':(last-1)+'号') + '→' + last + '号';
  };
  machine.firstBroken = function(){
    if (!machine.ballArrived) return null;
    for (var i=1;i<=12;i++){
      if (machine.fallen[i] && !machine.chainOK(i)){
        var e = machine.evidence['d'+i] || [];
        var src = i===1?'小车':(i-1)+'号';
        if (!e.some(function(x){ return x.src===src; })) return '首次缺证: ' + src + '→' + i + '号 无接触记录';
        return '首次缺证: ' + src + '→' + i + '号 有接触但无传能证据';
      }
    }
    return null;
  };
  machine.ringVerified = function(){
    if (!machine.rings.length) return false;
    var e = machine.evidence['hammer'] || [];
    return machine.chainOK(12) && e.some(function(x){ return x.transfer; });
  };
  machine.anomalySummary = function(){
    var all = machine.anomalies.slice();
    for (var kk in machine.anomaliesOpen) all.push(machine.anomaliesOpen[kk]);
    var minor = all.filter(function(a){ return a.maxDepth <= CONFIG.tolSevere; });
    var severe = all.filter(function(a){ return a.maxDepth > CONFIG.tolSevere; });
    return { minor: minor, severe: severe, crossed: !!machine._crossed };
  };
  machine.downstreamState = function(){
    var mv = [];
    for (var i=0;i<12;i++){
      if (machine._partition && i+1 <= machine._partition.k) continue;
      var dm = dominoes[i];
      if (tiltDeg(dm) > 3 || Math.abs(dm.angularVelocity) > 0.03 || Math.hypot(dm.velocity.x, dm.velocity.y) > 8) mv.push('d'+(i+1));
    }
    if (Math.hypot(hammer.velocity.x, hammer.velocity.y) > 8 || tiltDeg(hammer) > 3) mv.push('hammer');
    if (machine.rings.length) mv.push('bell');
    return mv;
  };
  machine.settled = function(){
    if (machine.simTime < 1.2) return false;
    for (var i=0;i<dyn.length;i++){
      var b = dyn[i];
      if (b.isStatic) continue;
      if (Math.hypot(b.velocity.x,b.velocity.y) > CONFIG.settle.vLin) { machine._settleT = 0; return false; }
      if (Math.abs(b.angularVelocity) > CONFIG.settle.vAng) { machine._settleT = 0; return false; }
    }
    machine._settleT = (machine._settleT||0) + DT_MS/1000;
    return machine._settleT >= CONFIG.settle.t;
  };
  machine.runFor = function(sec){ var tgt = machine.step + Math.round(sec*STEPS_PER_S); while (machine.step < tgt) step(); return machine; };
  machine.runTo = function(maxSec){
    var maxStep = machine.step + Math.round(maxSec*STEPS_PER_S);
    while (machine.step < maxStep){ step(); if (machine.settled()) break; }
    return machine;
  };
  machine.exportTrajectory = function(){
    var cols = [];
    for (var i=0;i<dyn.length;i++) cols.push(logCols[i].slice(0, logN*6));
    return {
      meta: { units:'mm; 模拟时间s; 角度rad(y向下,顺时针为正)', stepsPerSec: STEPS_PER_S,
              note:'原始轨迹: 每步每动态体 [x,y,angle,vx,vy,angVel]', config: CONFIG, run: opt },
      names: logNames.slice(), t0: 0, steps: logN, bodies: cols,
      contacts: machine.contacts, rings: machine.rings, anomalies: machine.anomalySummary(),
      fallen: machine.fallen.slice(), fallenAt: machine.fallenAt.slice(),
      ballArrivalT: machine.ballArrivalT, h0Actual: machine.h0Actual,
      readouts: { n: machine.fallenCount(), m: machine.verifiedCount(),
                  lastSupported: machine.lastSupportedLabel(), firstBroken: machine.firstBroken(),
                  ringVerified: machine.ringVerified(), gateReleased: machine.gateReleased,
                  doorMaxTilt: +machine.doorMaxTilt.toFixed(1), boltDX: +machine.boltDX.toFixed(1),
                  doorDY: +machine.doorDY.toFixed(1) }
    };
  };
  return machine;
}

return { CONFIG: CONFIG, buildMachine: buildMachine, STEPS_PER_S: STEPS_PER_S };
});
