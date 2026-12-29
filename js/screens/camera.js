// Taking photos of clothes, or choosing some that exist. Done leads on to describing them.

import { makePictures, picturesOfFile, release } from '../pictures.js';
import { h, icon, iconButton, problem, show } from '../ui.js';

export function showCamera({ go }) {
  const taken = []; // {photo, thumb}
  const video = h('video', { autoplay: true, playsinline: true });
  video.muted = true;
  const message = h('p', { class: 'camera-message', role: 'status', hidden: true });
  const light = iconButton('light', 'Light', () => setLight(!lightOn));
  light.hidden = true;
  const files = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => addFiles([...files.files]) });
  const shutter = h('button', { class: 'shutter', 'aria-label': 'Take photo', disabled: true, onclick: capture });
  const done = h('button', { class: 'camera-button', onclick: finish });

  let stream = null;
  let track = null;
  let lightOn = false;
  let left = false;
  let cameraUsed = false;
  let working = Promise.resolve(); // pictures are made one after another

  const update = () => {
    done.textContent = taken.length ? `Done · ${taken.length}` : 'Done';
    done.disabled = !taken.length;
  };
  const say = (text) => {
    message.textContent = text;
    message.hidden = !text;
  };

  show(h('div', { class: 'screen camera-screen', id: 'camera' },
    video, message,
    h('header', { class: 'camera-top' }, iconButton('close', 'Close', close), light),
    h('footer', { class: 'camera-bottom' },
      h('button', { class: 'camera-button', onclick: () => files.click() }, icon('photos'), 'Photos'), shutter, done, files)),
  () => {
    left = true;
    stream?.getTracks().forEach((t) => t.stop());
  });
  update();
  start();

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) return say('This browser gives no camera access. Use Photos to add pictures.');
    let opened;
    try {
      opened = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 }, aspectRatio: { ideal: 4 / 3 } },
      });
    } catch (e) {
      return say(e.name === 'NotAllowedError'
        ? 'Camera access is off. Allow it for this app in Settings, or use Photos to add pictures.'
        : `The camera could not be started (${e.name}). Use Photos to add pictures.`);
    }
    if (left) return opened.getTracks().forEach((t) => t.stop());
    stream = opened;
    [track] = stream.getVideoTracks();
    track.addEventListener('ended', () => {
      shutter.disabled = true;
      say('The camera has stopped. Tap Done, or close this screen and open it again.');
    });
    video.srcObject = stream;
    await video.play().catch(() => {});
    shutter.disabled = false;
    light.hidden = !track.getCapabilities?.().torch;
  }

  async function setLight(on) {
    try {
      await track.applyConstraints({ advanced: [{ torch: on }] });
      lightOn = on;
      light.classList.toggle('on', on);
    } catch (e) {
      console.warn('Light not available', e);
    }
  }

  /** Makes pictures after those before it, and keeps them unless the screen was left. */
  function add(make) {
    working = working.then(async () => {
      if (left) return;
      try {
        taken.push(await make());
      } catch (e) {
        problem('A picture could not be used.', e);
      }
      update();
    });
    return working;
  }

  function capture() {
    if (!video.videoWidth) return;
    cameraUsed = true;
    const frame = h('canvas', { width: video.videoWidth, height: video.videoHeight });
    frame.getContext('2d').drawImage(video, 0, 0);
    shutter.classList.add('flash');
    setTimeout(() => shutter.classList.remove('flash'), 200);
    add(() => makePictures(frame).finally(() => release(frame)));
  }

  async function addFiles(chosen) {
    files.value = '';
    if (!chosen.length) return;
    const before = message.hidden ? '' : message.textContent;
    say(chosen.length === 1 ? 'Reading the picture…' : `Reading ${chosen.length} pictures…`);
    for (const file of chosen) add(() => picturesOfFile(file));
    await working;
    say(before);
    // With photos chosen and none taken, there is nothing more to do here.
    if (!cameraUsed) finish();
  }

  async function finish() {
    await working;
    if (!left && taken.length) go('add', { pictures: taken });
  }

  function close() {
    if (taken.length && !confirm(taken.length === 1 ? 'Discard the photo?' : `Discard ${taken.length} photos?`)) return;
    go('wardrobe');
  }
}
