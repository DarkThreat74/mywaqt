"use client";

import { useEffect, useRef, useState } from "react";
import { keyPose, keyPose3D, scorePose, worstJoint, OneEuro, type AnyPose, type KeyPose, type KeyPose3D, type Pt } from "@/lib/workout/poseGuide";
import { getPoseLandmarker } from "@/lib/workout/poseModel";
import { detectShirtless } from "@/lib/workout/shirtDetect";

export interface CaptureResult {
  dataUrl: string;
  photoMime: string;
  pose: number[][]; // 33 image landmarks [x,y]
  worldPose: number[][] | null; // 33 world landmarks [x,y,z] meters — powers 3D pose matching
  analysis: {
    shirtless: boolean | null;
    skinRatio: number | null;
    matchScore: number | null; // pose-match % at shutter time
  };
}

interface Props {
  angle: "front" | "side" | "back" | "flexFront" | "flexBack";
  /** normalized target pose (user's prior photo or built-in stance) */
  targetPose: KeyPose;
  /** 3D world-space target from the prior photo — enables view-invariant scoring */
  targetWorldPose?: KeyPose3D | null;
  /** true when targetPose came from the user's own photo — stricter match */
  personalTarget?: boolean;
  /** prior photo dataURL drawn faintly under the guide */
  ghostImage?: string | null;
  onCapture: (r: CaptureResult) => void;
  onCancel?: () => void;
}

const BONES: [keyof KeyPose, keyof KeyPose][] = [
  ["shL", "shR"], ["shL", "elL"], ["elL", "wrL"], ["shR", "elR"], ["elR", "wrR"],
  ["shL", "hipL"], ["shR", "hipR"], ["hipL", "hipR"],
  ["hipL", "kneeL"], ["kneeL", "ankL"], ["hipR", "kneeR"], ["kneeR", "ankR"],
  ["shL", "nose"], ["shR", "nose"], ["nose", "hipL"], ["nose", "hipR"], // neck + spine hints
];
// Joints drawn as dots so the guide reads as a body, not a stick figure.
const JOINTS: (keyof KeyPose)[] = ["nose", "shL", "shR", "elL", "elR", "wrL", "wrR", "hipL", "hipR", "kneeL", "kneeR", "ankL", "ankR"];
const HINTS: Record<Props["angle"], string> = {
  front: "Face the camera · arms relaxed at your sides · feet shoulder-width",
  side: "Turn sideways · whole body in frame · arms relaxed",
  back: "Back to the camera · same stance as the front shot",
  flexFront: "Front double-biceps · elbows out at shoulder height · fists up",
  flexBack: "Back double-biceps · same arm position · squeeze lats and glutes",
};

/** Spoken form of each hint — voice directions need verbs, not labels. */
const SPEAK: Record<string, string> = {
  "step into the frame": "Step into the frame",
  "step closer to the camera": "Move closer to the camera",
  "step back — fit your whole body": "Move back a little",
  "tilt the phone up — head is cut off": "Tilt the phone up — your head is cut off",
  "a little to your left": "Move a little to your left",
  "a little to your right": "Move a little to your right",
};

export default function GuidedCamera({ angle, targetPose, targetWorldPose, personalTarget, ghostImage, onCapture, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [modelState, setModelState] = useState<"loading" | "ready" | "failed">("loading");
  const modelOk = modelState === "ready";
  const [camError, setCamError] = useState("");
  // Frozen frame preview after a successful shot — Retake/Use before commit.
  const [preview, setPreview] = useState<CaptureResult | null>(null);
  const previewRef = useRef<CaptureResult | null>(null);
  useEffect(() => { previewRef.current = preview; }, [preview]);
  // Escape hatch: pose model works but the score never reaches the bar — let
  // the user take the shot unguided rather than dead-end on the shutter.
  const [escapeGuide, setEscapeGuide] = useState(false);
  const escapeRef = useRef(false);
  useEffect(() => { escapeRef.current = escapeGuide; }, [escapeGuide]);
  const [score, setScore] = useState(0);
  const [worstHint, setWorstHint] = useState<string | null>(null);
  const [shirtOn, setShirtOn] = useState<boolean | null>(null); // true = fabric detected
  const [aligned, setAligned] = useState(false);
  const [holdPct, setHoldPct] = useState(0); // 0..1 — ring fill before auto-capture
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [voiceOn, setVoiceOn] = useState(true);
  const voiceOnRef = useRef(true);
  useEffect(() => { voiceOnRef.current = voiceOn; if (!voiceOn) try { speechSynthesis.cancel(); } catch { /* noop */ } }, [voiceOn]);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  const alignSince = useRef(0);
  const moveN = useRef(0);
  const capturing = useRef(false);
  const alignedRef = useRef(false);
  // Props that can change after mount (prior photo loads async) — read via refs
  // inside the detection loop so it never goes stale.
  const targetRef = useRef(targetPose);
  useEffect(() => { targetRef.current = targetPose; }, [targetPose]);
  const targetWorldRef = useRef<KeyPose3D | null>(targetWorldPose ?? null);
  useEffect(() => { targetWorldRef.current = targetWorldPose ?? null; }, [targetWorldPose]);
  const onCaptureRef = useRef(onCapture);
  useEffect(() => { onCaptureRef.current = onCapture; }, [onCapture]);
  // The shutter button calls through a ref — no window-global capture hook.
  const captureRef = useRef<() => void>(() => {});
  const personalRef = useRef(!!personalTarget);
  useEffect(() => { personalRef.current = !!personalTarget; }, [personalTarget]);
  const ghostRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!ghostImage) { ghostRef.current = null; return; }
    let dead = false;
    const img = new Image();
    img.src = ghostImage;
    img.onload = () => { if (!dead) ghostRef.current = img; };
    return () => { dead = true; };
  }, [ghostImage]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let landmarker: import("@mediapipe/tasks-vision").PoseLandmarker | null = null;
    let raf = 0;
    let poseModelOk = false;
    let modelLoading = true; // shutter stays disabled until the model resolves
    let lastPlayTry = 0;
    capturing.current = false; // refs survive angle changes — reset per mount
    const video = videoRef.current!, canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;

    const resize = () => {
      const r = video.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
    };
    const ro = new ResizeObserver(resize);
    ro.observe(video);

    // objectFit:cover crops the video — map frame-normalized landmark coords
    // through the same cover transform so the guide lands on the body.
    type MapFn = (p: Pt) => Pt;
    const view = (): { map: MapFn; rect: { x: number; y: number; w: number; h: number } } => {
      const r = canvas.getBoundingClientRect();
      const dprX = canvas.width / Math.max(1, r.width);
      const dprY = canvas.height / Math.max(1, r.height);
      const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
      const s = Math.max(r.width / vw, r.height / vh);
      const dw = vw * s, dh = vh * s;
      const ox = (r.width - dw) / 2, oy = (r.height - dh) / 2;
      // The <video> is CSS-scaled about its center — the skeleton must ride
      // the same zoom while the ghost rect stays unzoomed on purpose.
      const z = zoomRef.current;
      const cx = (r.width / 2) * dprX, cy = (r.height / 2) * dprY;
      return {
        map: (p) => {
          const bx = (ox + p[0] * dw) * dprX, by = (oy + p[1] * dh) * dprY;
          return [cx + (bx - cx) * z, cy + (by - cy) * z];
        },
        rect: { x: ox * dprX, y: oy * dprY, w: dw * dprX, h: dh * dprY },
      };
    };

    const drawSkeleton = (pose: KeyPose, map: MapFn, color: string, width: number, dash: number[]) => {
      ctx.save();
      // Thick round-capped strokes read as a body silhouette, not a stick man.
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (const [a, b] of BONES) {
        const pa = map(pose[a] as Pt), pb = map(pose[b] as Pt);
        ctx.beginPath();
        ctx.moveTo(pa[0], pa[1]);
        ctx.lineTo(pb[0], pb[1]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      for (const j of JOINTS) {
        const p = map(pose[j] as Pt);
        ctx.beginPath();
        ctx.arc(p[0], p[1], width * 0.75, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    // Target pose drawn as a filled body — capsule limbs, torso quad, head
    // ellipse. A silhouette reads instantly where a stick figure looks
    // like scaffolding; the user matches the SHAPE, not the bones.
    const drawBody = (pose: KeyPose, map: MapFn) => {
      const pt = (j: keyof KeyPose) => map(pose[j] as Pt);
      const midP = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const mHipM = map(midP(pose.hipL as Pt, pose.hipR as Pt));
      const mShM = map(midP(pose.shL as Pt, pose.shR as Pt));
      const torsoPx = Math.hypot(mShM[0] - mHipM[0], mShM[1] - mHipM[1]) || canvas.width * 0.2;
      const FILL = "rgba(255,255,255,0.28)";
      const EDGE = "rgba(255,255,255,0.75)";
      ctx.save();
      // limbs — round-capped thick strokes read as flesh, not wireframe
      ctx.strokeStyle = FILL; ctx.lineCap = "round"; ctx.lineJoin = "round";
      const limb = (a: keyof KeyPose, b: keyof KeyPose, w: number) => {
        const pa = pt(a), pb = pt(b);
        ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
      };
      limb("shL", "elL", torsoPx * 0.16); limb("elL", "wrL", torsoPx * 0.13);
      limb("shR", "elR", torsoPx * 0.16); limb("elR", "wrR", torsoPx * 0.13);
      limb("hipL", "kneeL", torsoPx * 0.24); limb("kneeL", "ankL", torsoPx * 0.18);
      limb("hipR", "kneeR", torsoPx * 0.24); limb("kneeR", "ankR", torsoPx * 0.18);
      // torso — trapezoid shoulders→hips
      const shl = pt("shL"), shr = pt("shR"), hpl = pt("hipL"), hpr = pt("hipR");
      ctx.fillStyle = FILL;
      ctx.beginPath();
      ctx.moveTo(shl[0], shl[1]); ctx.lineTo(shr[0], shr[1]);
      ctx.lineTo(hpr[0], hpr[1]); ctx.lineTo(hpl[0], hpl[1]);
      ctx.closePath(); ctx.fill();
      // neck column
      const mShPx = pt("shL"), mShr = pt("shR"), nose = pt("nose");
      const neckTop: Pt = [nose[0], nose[1] + torsoPx * 0.05];
      const neckBot = midP(mShPx, mShr);
      ctx.lineWidth = torsoPx * 0.14;
      ctx.beginPath(); ctx.moveTo(neckBot[0], neckBot[1]); ctx.lineTo(neckTop[0], neckTop[1]); ctx.stroke();
      // head — ellipse above the neck line
      const headR = torsoPx * 0.22;
      ctx.beginPath();
      ctx.ellipse(nose[0], nose[1] - headR * 0.35, headR * 0.72, headR, 0, 0, Math.PI * 2);
      ctx.fill();
      // thin bright outline so the silhouette stays readable on light scenes
      ctx.strokeStyle = EDGE; ctx.lineWidth = Math.max(1.5, torsoPx * 0.02);
      ctx.beginPath();
      ctx.ellipse(nose[0], nose[1] - headR * 0.35, headR * 0.72, headR, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(shl[0], shl[1]); ctx.lineTo(shr[0], shr[1]);
      ctx.lineTo(hpr[0], hpr[1]); ctx.lineTo(hpl[0], hpl[1]);
      ctx.closePath(); ctx.stroke();
      ctx.restore();
    };

    const drawGhost = (rect: { x: number; y: number; w: number; h: number }) => {
      const img = ghostRef.current;
      if (!img) return;
      // Prior photo shares the camera's aspect — cover-fit inside the video rect.
      const s = Math.max(rect.w / img.width, rect.h / img.height);
      const w = img.width * s, h = img.height * s;
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.drawImage(img, rect.x + (rect.w - w) / 2, rect.y + (rect.h - h) / 2, w, h);
      ctx.restore();
    };

    // Empty-frame guide: a dashed body outline region so first-time users
    // know where to stand before any pose is detected.
    const drawFrameGuide = () => {
      const W = canvas.width, H = canvas.height;
      const m = Math.min(W, H);
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.4)";
      ctx.lineWidth = Math.max(2, m * 0.005);
      ctx.setLineDash([m * 0.018, m * 0.018]);
      ctx.beginPath();
      ctx.roundRect(W * 0.1, H * 0.04, W * 0.8, H * 0.92, m * 0.05);
      ctx.stroke();
      ctx.restore();
    };

    // One Euro filter (same trick MediaPipe uses internally) kills landmark
    // jitter — without it the score flickers and can never settle. Unlike a
    // fixed EMA it's speed-adaptive: dead smooth while holding still, near-
    // zero lag while stepping into position. ~11fps inference is plenty for
    // a hold-still check; the canvas still redraws every RAF.
    const DETECT_MS = 90;
    let lastDetect = 0;
    let smooth: KeyPose | null = null;
    let smoothW: KeyPose3D | null = null;
    let lastK: KeyPose | null = null;
    let lastKw: KeyPose3D | null = null;
    // Raw 33-point landmarks, kept for capture() fallback if the shutter-time
    // detect hiccups — otherwise the photo loses its pose guide data.
    let lastLm: { x: number; y: number }[] = [];
    let lastWlm: { x: number; y: number; z?: number }[] = [];
    let lastShirtCheck = 0;
    let shirtOnLocal: boolean | null = null;
    const JOINT_KEYS = ["nose","shL","shR","elL","elR","wrL","wrR","hipL","hipR","kneeL","kneeR","ankL","ankR"] as const;
    // One filter per joint coordinate — 2D normalized coords and 3D meters
    // share similar magnitudes (~0.5), so one parameter set serves both.
    // Countdown timing — 450ms to declare alignment, then 3-2-1 pace, shot
    // at 2.3s total. Longer than the old 1.4s because the countdown itself
    // is the point: it proves the pose is actually held, not just grazed.
    const CAPTURE_MS = 2300;
    let cdStage = 0;
    // Voice directions — the camera is usually propped across the room with
    // the rear lens on you, so spoken cues matter more than on-screen text.
    // Throttled: a hint speaks on change, repeats only after 6s unchanged,
    // and never stacks more often than every 2.4s.
    let lastSpeakAt = 0;
    let lastSpoke = "";
    // Pick the most natural voice the device offers — neural/natural voices
    // first, then known-good OS defaults, then any local English voice.
    // getVoices() is often empty on the first call; voiceschanged refills it.
    let voice: SpeechSynthesisVoice | null = null;
    const pickVoice = () => {
      try {
        const vs = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
        voice = vs.find((v) => /natural|neural|online/i.test(v.name))
          ?? vs.find((v) => /google us english/i.test(v.name))
          ?? vs.find((v) => /samantha|zira|aria|jenny/i.test(v.name))
          ?? vs.find((v) => v.localService)
          ?? vs[0]
          ?? null;
      } catch { /* keep default */ }
    };
    try {
      pickVoice();
      speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
    } catch { /* no voice support */ }
    const speak = (text: string, force = false) => {
      if (!voiceOnRef.current || typeof speechSynthesis === "undefined") return;
      const now = performance.now();
      if (!force) {
        if (text === lastSpoke && now - lastSpeakAt < 6000) return;
        if (now - lastSpeakAt < 2400) return;
      }
      lastSpeakAt = now; lastSpoke = text;
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        if (voice) u.voice = voice;
        u.rate = 1.0; u.pitch = 1.0; u.volume = 0.95;
        speechSynthesis.speak(u);
      } catch { /* no voice support */ }
    };

    const euro = new Map<string, OneEuro>();
    const filt = <T extends KeyPose | KeyPose3D>(p: T, dims: number, t: number): T => {
      const out = { ...p } as T;
      for (const j of JOINT_KEYS) {
        const arr = p[j] as number[];
        const sm = arr.map((v, i) => {
          const key = `${j}${i === 2 ? "z" : i === 1 ? "y" : "x"}${dims}`;
          let f = euro.get(key);
          if (!f) { f = new OneEuro(); euro.set(key, f); }
          return f.next(v, t);
        });
        ((out as unknown) as Record<string, number[]>)[j] = sm;
      }
      return out;
    };

    const loop = () => {
      if (cancelled) return;
      // Frozen preview up — stop detecting entirely (saves CPU/battery and
      // prevents any scoring behind the overlay) until Retake clears it.
      if (previewRef.current) { raf = requestAnimationFrame(loop); return; }
      if (video.readyState >= 2) {
        // Autoplay can be blocked until a user gesture — keep retrying.
        if (video.paused && performance.now() - lastPlayTry > 1000) {
          lastPlayTry = performance.now();
          video.play().catch(() => {});
        }
        const now = performance.now();
        if (landmarker && now - lastDetect >= DETECT_MS) {
          lastDetect = now;
          try {
            const res = landmarker.detectForVideo(video, now);
            const lm = res.landmarks?.[0];
            const wlm = res.worldLandmarks?.[0];
            const k = lm ? keyPose(lm) : null;
            const kw = wlm ? keyPose3D(wlm) : null;
            if (lm?.length === 33) lastLm = lm;
            if (wlm?.length === 33) lastWlm = wlm;
            // Shirt check ~1.4×/sec — pixel sampling is cheap but not free.
            if (lm?.length === 33 && now - lastShirtCheck > 700) {
              lastShirtCheck = now;
              const sh = detectShirtless(video, video.videoWidth || 1, video.videoHeight || 1, lm);
              if (sh) {
                shirtOnLocal = !sh.shirtless;
                setShirtOn((prev) => (prev === shirtOnLocal ? prev : shirtOnLocal));
              }
            }
            smooth = k ? filt(k, 2, now) : null;
            smoothW = kw ? filt(kw, 3, now) : null;
            if (!k) euro.forEach((f) => f.reset()); // stale filter state must not bleed into the next person/frame
            lastK = smooth; lastKw = smoothW;
          } catch { /* detection hiccup — keep last frame */ }
        }
        // Ghost + skeleton redraw every frame from the latest pose.
        const { map, rect } = view();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawGhost(rect);
        // Faint center line — "keep yourself in the middle" needs a target.
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.setLineDash([6, 10]);
        ctx.lineWidth = Math.max(1, canvas.width * 0.002);
        ctx.beginPath();
        ctx.moveTo(rect.x + rect.w / 2, rect.y);
        ctx.lineTo(rect.x + rect.w / 2, rect.y + rect.h);
        ctx.stroke();
        ctx.restore();
        {
        const k = lastK;
        const kw = lastKw;
        if (!k) {
            drawFrameGuide();
            alignSince.current = 0;
            cdStage = 0;
            setWorstHint(null);
            setHoldPct((p) => (p !== 0 ? 0 : p));
            // Clear the readout too — a stale "60% match" over an empty frame
            // reads as a false positive and confuses the alignment flow.
            setScore(0);
            if (alignedRef.current) { setAligned(false); alignedRef.current = false; }
          }
          if (k) {
            // Person-present gate: a pose "detected" on furniture/shadows has
            // low core visibility — score only real bodies, never ghost poses.
            // SIDE STANCES: the occluded (far-side) shoulder and hip score
            // near zero — averaging all four gates a legit profile out.
            // Take the better of all-four and near-side-only visibility.
            const coreVis = k.vis
              ? Math.max(
                  ((k.vis.shL ?? 1) + (k.vis.shR ?? 1) + (k.vis.hipL ?? 1) + (k.vis.hipR ?? 1)) / 4,
                  (Math.max(k.vis.shL ?? 1, k.vis.shR ?? 1) + Math.max(k.vis.hipL ?? 1, k.vis.hipR ?? 1)) / 2 * 0.9,
                )
              : 1;
            const midHipF: Pt = [(k.hipL[0] + k.hipR[0]) / 2, (k.hipL[1] + k.hipR[1]) / 2];
            const midShF: Pt = [(k.shL[0] + k.shR[0]) / 2, (k.shL[1] + k.shR[1]) / 2];
            const torsoF = Math.hypot(midShF[0] - midHipF[0], midShF[1] - midHipF[1]) || 1e-4;
            // Lateral centering — words name the PERSON's own direction,
            // which lands correctly for both cameras: rear-cam users face
            // the lens (their left = image right); front-cam users watch a
            // mirrored preview where screen-right = their right. Same
            // mapping either way.
            const bodyCx = (midShF[0] + midHipF[0]) / 2;
            const lateral =
              bodyCx < 0.44 ? "a little to your left" :
              bodyCx > 0.56 ? "a little to your right" : null;
            // Framing hints — the pose can match while the shot is unusable.
            const noseY = k.nose[1];
            const frameHint =
              coreVis < 0.45 ? "step into the frame"
              : torsoF < 0.16 ? "step closer to the camera"
              : torsoF > 0.62 ? "step back — fit your whole body"
              : noseY < 0.03 ? "tilt the phone up — head is cut off"
              : lateral;
            const tp = targetRef.current;
            const tp3 = targetWorldRef.current;
            const use3D = !!(tp3 && kw);
            const scoreTarget: AnyPose = use3D ? tp3! : tp;
            const scoreCurrent: AnyPose = use3D ? kw! : k;
            const s = coreVis < 0.45 ? 0 : scorePose(scoreTarget, scoreCurrent);
            setScore((prev) => (Math.abs(prev - s) > 4 ? s : prev));
            // Blended angle+OKS score — a correct stance lands ~85-95 under
            // jitter; thresholds tuned to the blend, not the old angle-only scale.
            const thr = personalRef.current ? 66 : 56;
            const w = s < thr ? worstJoint(scoreTarget, scoreCurrent) : null;
            const hint = frameHint ?? (w ? `check your ${w.name}` : null);
            setWorstHint((prev) => (prev === hint ? prev : hint));
            if (hint && !capturing.current) speak(SPEAK[hint] ?? hint);
            if (s >= thr && !frameHint) {
              if (!alignSince.current) alignSince.current = performance.now();
              const held = performance.now() - alignSince.current;
              setHoldPct((p) => {
                const v = Math.min(1, held / CAPTURE_MS);
                return Math.abs(p - v) > 0.03 ? v : p;
              });
              if (held > 450 && !alignedRef.current) { setAligned(true); alignedRef.current = true; speak("Hold still", true); }
              // Spoken countdown — "three… two… one" then the shutter fires
              // itself. Breaking the pose mid-countdown resets it and calls
              // the move out loud.
              const stage = held > 1900 ? 3 : held > 1300 ? 2 : held > 700 ? 1 : 0;
              if (stage > cdStage && alignedRef.current) {
                cdStage = stage;
                speak(["", "Three", "Two", "One"][stage], true);
              }
              if (held > CAPTURE_MS && !capturing.current) { speak("Got it", true); captureRef.current(); }
            } else {
              // Hysteresis: "aligned" only drops 8 points below the entry
              // threshold — at the boundary the score hovers and without a
              // deadband the shutter would strobe locked/unlocked.
              const dropped = s < thr - 8 || !!frameHint;
              if (dropped && alignedRef.current) {
                moveN.current += 1;
                speak(moveN.current > 1 ? "You moved again — hold the pose" : "You moved — hold the pose", true);
              }
              alignSince.current = 0;
              cdStage = 0;
              setHoldPct((p) => (p !== 0 ? 0 : p));
              if (dropped && alignedRef.current) { setAligned(false); alignedRef.current = false; }
            }
            // Both poses are torso-normalized around mid-hip, so the target
            // overlays the user by re-projecting through THEIR detected frame.
            const targetFrame = {} as KeyPose;
            for (const key of JOINT_KEYS) {
              const p = tp[key] as Pt;
              targetFrame[key] = [midHipF[0] + p[0] * torsoF, midHipF[1] + p[1] * torsoF];
            }
            drawBody(targetFrame, map);
            drawSkeleton(k, map, "rgba(255,180,90,0.95)", canvas.width * 0.018, []);
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };

    const capture = () => {
      if (capturing.current || previewRef.current || !video.videoWidth) return;
      if (modelLoading) return; // never allow an unguided shot mid-load
      if (poseModelOk && !alignedRef.current && !escapeRef.current) return;
      capturing.current = true;
      const vw = video.videoWidth, vh = video.videoHeight;
      const z = zoomRef.current;
      // Crop the center region at the current zoom so the saved photo
      // matches what the user framed against the ghost.
      const cw = vw / z, ch = vh / z;
      const sx = (vw - cw) / 2, sy = (vh - ch) / 2;
      const scale = Math.min(1, 1920 / Math.max(cw, ch));
      const out = document.createElement("canvas");
      out.width = Math.round(cw * scale); out.height = Math.round(ch * scale);
      const outCtx = out.getContext("2d")!;
      outCtx.drawImage(video, sx, sy, cw, ch, 0, 0, out.width, out.height);
      // Timestamp burned into the saved frame — progress photos must prove
      // their date. Subtle pill bottom-left, same as the timelapse export.
      const stamp = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      const fs = Math.max(14, Math.round(out.width * 0.022));
      outCtx.font = `600 ${fs}px system-ui, sans-serif`;
      const tw = outCtx.measureText(stamp).width;
      const padX = fs * 0.7, padY = fs * 0.55, bx = padX * 0.7, by = out.height - padY - fs * 1.15;
      outCtx.fillStyle = "rgba(0,0,0,0.55)";
      outCtx.beginPath();
      outCtx.roundRect(bx, by, tw + padX * 2, fs + padY * 2, fs * 0.4);
      outCtx.fill();
      outCtx.fillStyle = "#fff";
      outCtx.textBaseline = "middle";
      outCtx.fillText(stamp, bx + padX, by + fs / 2 + padY);
      // WebP q0.9 — ~40% smaller than JPEG at this quality; fall back if unsupported.
      const webp = out.toDataURL("image/webp", 0.9);
      const mime = webp.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
      const dataUrl = mime === "image/webp" ? webp : out.toDataURL("image/jpeg", 0.92);
      // grab the freshest landmarks for next time's guide — image coords for
      // the overlay, world coords (meters) for view-invariant 3D scoring
      let pose: number[][] = [];
      let worldPose: number[][] | null = null;
      let freshK: KeyPose | null = null, freshKw: KeyPose3D | null = null;
      let freshLm = lastLm;
      let freshDetect = false;
      // Landmarks are full-frame normalized — remap into the cropped frame
      // so the stored pose lines up with the zoomed photo next check-in.
      const cropX = (x: number) => (x - sx / vw) * z;
      const cropY = (y: number) => (y - sy / vh) * z;
      try {
        // MediaPipe requires strictly increasing timestamps — a shutter tap
        // inside the same ms as the loop's last detect would throw.
        const res = landmarker?.detectForVideo(video, Math.max(performance.now(), lastDetect + 1));
        const lm = res?.landmarks?.[0];
        const w = res?.worldLandmarks?.[0];
        if (lm?.length === 33) {
          lastLm = lm; freshLm = lm; freshK = keyPose(lm); freshDetect = true;
          pose = lm.map((l) => [cropX(l.x), cropY(l.y)]);
        }
        if (w?.length === 33) {
          lastWlm = w; freshKw = keyPose3D(w);
          worldPose = w.map((l) => [l.x, l.y, l.z ?? 0]);
        }
      } catch { /* fall through to cached landmarks */ }
      if (!pose.length && lastLm.length === 33) pose = lastLm.map((l) => [cropX(l.x), cropY(l.y)]);
      if (!worldPose && lastWlm.length === 33) worldPose = lastWlm.map((l) => [l.x, l.y, l.z ?? 0]);

      // Picture analysis: clothing state + the live match score at the
      // shutter moment. Only computed on a FRESH detection — cached
      // landmarks describe a different moment and would mislabel the photo.
      let shirtless: boolean | null = null, skinRatio: number | null = null, matchScore: number | null = null;
      if (freshDetect) {
        try {
          // Landmarks are full-frame normalized — remap into the CROPPED
          // photo the same way `pose` is stored, or the skin sampler reads
          // the wrong pixels whenever zoom > 1.
          const sh = detectShirtless(out, out.width, out.height, freshLm.map((l) => ({ x: cropX(l.x), y: cropY(l.y) })));
          if (sh) { shirtless = sh.shirtless; skinRatio = sh.skinRatio; }
        } catch { /* analysis is best-effort */ }
        const ck = freshK ?? lastK, cw = freshKw ?? lastKw;
        if (ck) {
          const tp = targetRef.current, tp3 = targetWorldRef.current;
          const use3D = !!(tp3 && cw);
          matchScore = scorePose(use3D ? tp3! : tp, use3D ? cw! : ck);
        }
      }
      // Freeze on a preview first — the user confirms or retakes before the
      // photo commits. capturing stays latched until they choose Use photo.
      setPreview({
        dataUrl, photoMime: mime, pose, worldPose,
        analysis: { shirtless, skinRatio, matchScore },
      });
    };
    captureRef.current = capture;

    (async () => {
      // Shared singleton — parsed once per session, reused across angles.
      // Kicked off in parallel with the camera permission prompt.
      const modelP = getPoseLandmarker().catch((err) => {
        console.error("[GuidedCamera] pose model", err);
        return null;
      });
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // ideal (not exact): a laptop has no rear camera — flip degrades
          // gracefully instead of erroring with OverconstrainedError.
          video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
      } catch (err) {
        console.error("[GuidedCamera] camera", err);
        // Honest copy — DOMException names mean nothing to users.
        const name = err instanceof DOMException ? err.name : "";
        setCamError(
          name === "NotAllowedError" ? "Camera access was denied — allow it in your browser settings and try again."
          : name === "NotFoundError" || name === "OverconstrainedError" ? "No camera was found on this device."
          : name === "NotReadableError" ? "The camera is busy in another app — close it and try again."
          : name === "SecurityError" ? "The browser blocked camera access on this page."
          : "The camera could not start."
        );
        if (!cancelled) setStatus("error");
        return;
      }
      if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      try { await video.play(); } catch { /* autoplay policies vary — play() retried below */ }

      // Pose model is best-effort — the camera and shutter work either way
      // so this can never dead-end. Shutter stays locked until this resolves
      // so nobody takes an unguided shot during the load window.
      // 12s cap — on a dead connection the singleton keeps warming in the
      // background, but this mount falls back to manual mode instead of
      // locking the shutter forever.
      landmarker = await Promise.race([
        modelP,
        new Promise<null>((res) => setTimeout(() => res(null), 12000)),
      ]);
      const modelReady = !!landmarker && !cancelled;
      modelLoading = false;
      if (cancelled) return;
      poseModelOk = modelReady;
      setModelState(modelReady ? "ready" : "failed");
      setStatus("ready");
      resize();
      loop(); // runs with or without the pose model — ghost + play retry
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      stream?.getTracks().forEach((t) => t.stop());
      try { speechSynthesis.cancel(); } catch { /* noop */ }
      // landmarker is a session-wide singleton — never close it here.
      captureRef.current = () => {};
    };
  }, [angle, facing]); // targetPose/onCapture/personalTarget read via refs — no restart

  // Pinch-to-zoom on the live feed — the ghost stays put so the user can
  // match their framing to the previous photo.
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onPtrDown = (e: React.PointerEvent) => { pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
  const onPtrMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (!pinch.current) pinch.current = { d, z: zoomRef.current };
      else if (pinch.current.d > 0) setZoom(Math.min(3, Math.max(1, pinch.current.z * (d / pinch.current.d))));
    }
  };
  const onPtrUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  // If the pose model is up but the match bar never fills after ~8s, the
  // shutter is effectively dead — surface an explicit escape instead of
  // leaving the user guessing.
  const [escapeOffered, setEscapeOffered] = useState(false);
  useEffect(() => {
    if (!modelOk || aligned || escapeOffered || escapeGuide) return;
    const t = setTimeout(() => setEscapeOffered(true), 8000);
    return () => clearTimeout(t);
  }, [modelOk, aligned, escapeOffered, escapeGuide]);

  const confirmPreview = () => {
    if (!preview) return;
    onCaptureRef.current(preview);
    // Keep capturing latched — the parent unmounts us on save; a second
    // tap before that render must not mint a duplicate photo.
    // (Reset happens at effect start on the next mount.)
  };
  const retakePreview = () => {
    setPreview(null);
    capturing.current = false;
    setEscapeGuide(false);
  };

  return (
    <div className="relative overflow-hidden rounded-2xl" style={{ backgroundColor: "#111", touchAction: "none" }}
      onPointerDown={onPtrDown} onPointerMove={onPtrMove} onPointerUp={onPtrUp} onPointerCancel={onPtrUp}>
      <video ref={videoRef} playsInline muted className="block w-full"
        style={{ aspectRatio: "3/4", objectFit: "cover", transform: `scale(${zoom})${facing === "user" ? " scaleX(-1)" : ""}` }} />
      {/* The canvas mirrors WITH the video on the front camera — landmarks
          are image-space, so flipping only the video would leave the
          skeleton off the body. Saved photos stay unmirrored on purpose:
          they're stored with matching raw-space landmarks, like any photo
          someone else would take of you. */}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full"
        style={facing === "user" ? { transform: "scaleX(-1)" } : undefined} />
      {status === "loading" && (
        <div className="absolute inset-0 grid place-items-center text-xs" style={{ color: "#e8ddc8" }}>
          Loading camera & pose model (first time only)…
        </div>
      )}
      {status === "error" && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center text-xs" style={{ color: "#e8ddc8" }}>
          <span>
            {camError || "The camera could not start."}{" "}
            {onCancel && <button type="button" onClick={onCancel} className="underline">Go back</button>}
          </span>
        </div>
      )}
      {preview && (
        <div className="absolute inset-0 z-10 flex flex-col" style={{ backgroundColor: "#111" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview.dataUrl} alt="Captured photo preview" className="min-h-0 w-full flex-1 object-contain" />
          {preview.analysis.matchScore != null && (
            <p className="pt-2 text-center text-[10px] tabular-nums" style={{ color: "#e8ddc8" }}>
              {preview.analysis.matchScore}% pose match
            </p>
          )}
          <div className="flex gap-2 p-4">
            <button type="button" onClick={retakePreview}
              className="flex-1 rounded-xl border py-3 text-sm"
              style={{ borderColor: "rgba(255,255,255,0.35)", color: "#e8ddc8" }}>Retake</button>
            <button type="button" onClick={confirmPreview}
              className="flex-1 rounded-xl py-3 text-sm font-semibold"
              style={{ backgroundColor: "#e8a04c", color: "#111" }}>Use photo</button>
          </div>
        </div>
      )}
      {status === "ready" && (
        <>
          {/* match pill — top center, out of the way of the subject */}
          {modelOk && (
            <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] tabular-nums"
              style={{ backgroundColor: "rgba(0,0,0,0.55)", color: aligned ? "#8fce6e" : "#e8ddc8" }}>
              {aligned ? "hold still" : score > 0 ? `${score}% match` : "finding you…"}
            </div>
          )}
          {/* voice directions toggle — spoken cues are for a phone propped
              across the room, so it defaults on */}
          <button type="button" onClick={() => setVoiceOn((v) => !v)}
            className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full text-sm"
            style={{ backgroundColor: "rgba(0,0,0,0.55)", color: voiceOn ? "#8fce6e" : "#e8ddc8" }}
            aria-label={voiceOn ? "Mute voice directions" : "Unmute voice directions"}
            aria-pressed={voiceOn}>
            {voiceOn ? "🔊" : "🔇"}
          </button>
          {/* camera flip — front camera for solo framing on a phone */}
          <button type="button" onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            className="absolute right-3 top-[52px] flex h-8 w-8 items-center justify-center rounded-full text-sm"
            style={{ backgroundColor: "rgba(0,0,0,0.55)", color: "#e8ddc8" }}
            aria-label={facing === "environment" ? "Switch to front camera" : "Switch to rear camera"}>
            🔄
          </button>
          <div className="absolute inset-x-0 bottom-0 px-4 pb-4 pt-10" style={{ background: "linear-gradient(transparent, rgba(0,0,0,0.8) 45%)" }}>
            <p className="text-center text-[12px] font-medium" style={{ color: "#e8ddc8" }}>
              {modelState === "loading" ? "Loading pose guide…"
                : modelOk ? (worstHint ?? HINTS[angle])
                : "Pose guide unavailable — frame yourself and tap the shutter"}
            </p>
            {modelOk && shirtOn === true && angle !== "front" && (
              <p className="mt-0.5 text-center text-[9px]" style={{ color: "#e8a04c" }}>
                Shirt detected — bare skin gives a cleaner {angle} silhouette
              </p>
            )}
            <div className="mt-3 flex items-center justify-center gap-4">
              <input type="range" min={1} max={3} step={0.1} value={zoom}
                onChange={(e) => setZoom(parseFloat(e.target.value))}
                className="h-1 w-20 cursor-pointer accent-[#e8a04c]" aria-label="Camera zoom" />
              {/* shutter wrapped in the hold ring — the ring fills over 1.4s
                  of alignment, then the photo takes itself */}
              <div className="relative h-20 w-20">
                {modelOk && (
                  <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
                    <circle cx="40" cy="40" r="36" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3" />
                    <circle cx="40" cy="40" r="36" fill="none" stroke="#e8a04c" strokeWidth="3" strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 36} strokeDashoffset={2 * Math.PI * 36 * (1 - holdPct)} />
                  </svg>
                )}
                <button type="button"
                  onClick={() => captureRef.current()}
                  disabled={modelState === "loading" || (modelOk && !aligned && !escapeGuide)}
                  className="absolute inset-2 flex items-center justify-center rounded-full border-4 text-lg"
                  style={{
                    borderColor: (modelOk && aligned) || escapeGuide ? "#e8a04c" : "rgba(255,255,255,0.3)",
                    backgroundColor: (modelOk && aligned) || escapeGuide ? "#e8a04c" : "rgba(255,255,255,0.15)",
                    color: "#111",
                    opacity: modelState === "loading" || (modelOk && !aligned && !escapeGuide) ? 0.5 : 1,
                  }}
                  aria-label="Capture photo">
                  ●
                </button>
              </div>
              <span className="w-20 text-center text-[9px] tabular-nums" style={{ color: "#e8ddc8" }}>{zoom.toFixed(1)}×</span>
            </div>
            {modelOk && !aligned && escapeOffered && !escapeGuide && (
              <button type="button" onClick={() => setEscapeGuide(true)}
                className="mx-auto mt-2 block text-[10px] underline" style={{ color: "#e8ddc8" }}>
                Guide won&apos;t match? Capture anyway
              </button>
            )}
            {escapeGuide && (
              <p className="mt-1 text-center text-[9px]" style={{ color: "#e8a04c" }}>
                Guide off — frame yourself and tap the shutter
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
