const video = document.getElementById("video");
const canvas = document.getElementById("overlay");
const ctx = canvas.getContext("2d");
const toggleCameraBtn = document.getElementById("toggleCamera");

const earValue = document.getElementById("earValue");
const earMetric = document.getElementById("earMetric");
const blinkCountEl = document.getElementById("blinkCount");
const statusText = document.getElementById("statusText");
const statusDot = document.getElementById("statusDot");
const detectorState = document.getElementById("detectorState");
const bpmMetric = document.getElementById("bpmMetric");
const messageBox = document.getElementById("messageBox");
const calibrationBadge = document.getElementById("calibrationBadge");
const sensitivitySlider = document.getElementById("sensitivitySlider");
const sensitivityValue = document.getElementById("sensitivityValue");

const DEFAULT_EAR_THRESHOLD = 0.22;
const CLOSED_FRAMES_REQUIRED = 2;
const PATTERN_WINDOW_MS = 3000;
const CALIBRATION_FRAMES = 45;
const BLINK_COOLDOWN_MS = 220;

let faceMesh;
let running = false;
let blinkCount = 0;
let closedFrameCount = 0;
let blinkInProgress = false;
let blinkTimestamps = [];
let patternTimestamps = [];
let earThreshold = DEFAULT_EAR_THRESHOLD;
let calibrationValues = [];
let calibrated = false;
let processingLoopId = null;
let lastBlinkTime = 0;
let manualSensitivity = false;

const LEFT_EYE = [33, 160, 158, 133, 153, 144];
const RIGHT_EYE = [362, 385, 387, 263, 373, 380];

function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function calculateEAR(landmarks, eyeIndexes) {
  const p1 = landmarks[eyeIndexes[0]];
  const p2 = landmarks[eyeIndexes[1]];
  const p3 = landmarks[eyeIndexes[2]];
  const p4 = landmarks[eyeIndexes[3]];
  const p5 = landmarks[eyeIndexes[4]];
  const p6 = landmarks[eyeIndexes[5]];

  const vertical1 = distance(p2, p6);
  const vertical2 = distance(p3, p5);
  const horizontal = distance(p1, p4);

  if (!horizontal) {
    return 0;
  }

  return (vertical1 + vertical2) / (2 * horizontal);
}

function average(arr) {
  return arr.reduce((sum, value) => sum + value, 0) / arr.length;
}

function drawEye(landmarks, eyeIndexes, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  eyeIndexes.forEach((idx, index) => {
    const point = landmarks[idx];
    const x = point.x * canvas.width;
    const y = point.y * canvas.height;
    if (index === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  const first = landmarks[eyeIndexes[0]];
  ctx.lineTo(first.x * canvas.width, first.y * canvas.height);
  ctx.stroke();
}

function updatePatternMessage() {
  const now = Date.now();
  patternTimestamps = patternTimestamps.filter((t) => now - t < PATTERN_WINDOW_MS);
  const recentBlinks = patternTimestamps.length;

  if (recentBlinks === 1) {
    messageBox.textContent = 'Message: "Yes"';
  } else if (recentBlinks === 2) {
    messageBox.textContent = 'Message: "No"';
  } else if (recentBlinks >= 3) {
    messageBox.textContent = 'Message: "Need Help"';
  } else {
    messageBox.textContent = "Waiting for blink pattern...";
  }
}

function registerBlink() {
  const now = Date.now();
  if (now - lastBlinkTime < BLINK_COOLDOWN_MS) {
    return;
  }

  lastBlinkTime = now;
  blinkCount += 1;
  blinkCountEl.textContent = String(blinkCount);
  patternTimestamps.push(now);
  blinkTimestamps.push(now);

  const oneMinuteAgo = now - 60000;
  blinkTimestamps = blinkTimestamps.filter((t) => t > oneMinuteAgo);
  bpmMetric.textContent = String(blinkTimestamps.length);

  updatePatternMessage();
}

function setCalibrationBadge(state, text) {
  calibrationBadge.classList.remove("badge-idle", "badge-calibrating", "badge-ready");
  if (state === "calibrating") {
    calibrationBadge.classList.add("badge-calibrating");
  } else if (state === "ready") {
    calibrationBadge.classList.add("badge-ready");
  } else {
    calibrationBadge.classList.add("badge-idle");
  }
  calibrationBadge.textContent = text;
}

function updateThresholdUI() {
  const value = earThreshold.toFixed(3);
  document.getElementById("thresholdMetric").textContent = value;
  sensitivitySlider.value = value;
  sensitivityValue.textContent = value;
}

function updateLiveStatus(active) {
  statusDot.classList.remove("idle", "live");
  statusDot.classList.add(active ? "live" : "idle");
  statusText.textContent = active ? "Live detection running" : "Camera not started";
  detectorState.textContent = active ? "Tracking" : "Idle";
  if (!active) {
    setCalibrationBadge("idle", "Not calibrated");
  }
}

function onResults(results) {
  if (!running) {
    return;
  }

  if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!results.multiFaceLandmarks || !results.multiFaceLandmarks.length) {
    earValue.textContent = "0.000";
    earMetric.textContent = "0.000";
    detectorState.textContent = "No face";
    return;
  }

  const landmarks = results.multiFaceLandmarks[0];
  const leftEAR = calculateEAR(landmarks, LEFT_EYE);
  const rightEAR = calculateEAR(landmarks, RIGHT_EYE);
  const currentEAR = average([leftEAR, rightEAR]);

  if (!calibrated) {
    calibrationValues.push(currentEAR);
    if (calibrationValues.length >= CALIBRATION_FRAMES) {
      if (!manualSensitivity) {
        const baselineEAR = average(calibrationValues);
        earThreshold = Math.min(0.24, Math.max(0.14, baselineEAR * 0.78));
      }
      updateThresholdUI();
      calibrated = true;
      setCalibrationBadge("ready", "Calibrated");
    }
  }

  drawEye(landmarks, LEFT_EYE, "#4ea1ff");
  drawEye(landmarks, RIGHT_EYE, "#74f0d5");

  const formattedEAR = currentEAR.toFixed(3);
  earValue.textContent = formattedEAR;
  earMetric.textContent = formattedEAR;

  if (!calibrated) {
    detectorState.textContent = "Calibrating...";
    setCalibrationBadge("calibrating", "Calibrating...");
    return;
  }

  if (currentEAR < earThreshold) {
    closedFrameCount += 1;
    detectorState.textContent = "Eyes closed";

    if (closedFrameCount >= CLOSED_FRAMES_REQUIRED && !blinkInProgress) {
      blinkInProgress = true;
      registerBlink();
    }
  } else {
    detectorState.textContent = "Eyes open";
    closedFrameCount = 0;
    blinkInProgress = false;
  }
}

async function setupFaceMesh() {
  faceMesh = new FaceMesh({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
  });

  faceMesh.setOptions({
    maxNumFaces: 1,
    refineLandmarks: true,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });

  faceMesh.onResults(onResults);
}

async function processFrames() {
  if (!running) {
    return;
  }

  if (video.readyState >= 2) {
    await faceMesh.send({ image: video });
  }

  processingLoopId = requestAnimationFrame(processFrames);
}

async function startCamera() {
  if (!faceMesh) {
    await setupFaceMesh();
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 960 },
      height: { ideal: 540 },
      facingMode: "user",
    },
    audio: false,
  });

  video.srcObject = stream;
  await video.play();

  running = true;
  calibrated = false;
  calibrationValues = [];
  closedFrameCount = 0;
  blinkInProgress = false;
  if (!manualSensitivity) {
    earThreshold = DEFAULT_EAR_THRESHOLD;
  }
  updateThresholdUI();
  setCalibrationBadge("calibrating", "Calibrating...");

  processingLoopId = requestAnimationFrame(processFrames);
  toggleCameraBtn.textContent = "Stop Camera";
  updateLiveStatus(true);
}

function stopCamera() {
  if (processingLoopId) {
    cancelAnimationFrame(processingLoopId);
    processingLoopId = null;
  }

  if (video.srcObject) {
    video.srcObject.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }

  running = false;
  closedFrameCount = 0;
  blinkInProgress = false;
  toggleCameraBtn.textContent = "Start Camera";
  updateLiveStatus(false);
}

sensitivitySlider.addEventListener("input", () => {
  manualSensitivity = true;
  earThreshold = Number(sensitivitySlider.value);
  updateThresholdUI();
});

toggleCameraBtn.addEventListener("click", async () => {
  try {
    if (running) {
      stopCamera();
    } else {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        detectorState.textContent = "Unsupported";
        statusText.textContent = "Browser does not support webcam access";
        return;
      }

      await startCamera();
    }
  } catch (error) {
    detectorState.textContent = "Camera error";
    statusText.textContent = "Unable to access camera (try localhost/HTTPS)";
    console.error(error);
  }
});

updateThresholdUI();
updateLiveStatus(false);
updatePatternMessage();
