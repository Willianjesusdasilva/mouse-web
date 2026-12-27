import { Mouse, supportsHidpp, vendorId } from './hidpp.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const supported = Boolean(navigator.hid);
const forms = ['dpi', 'rate', 'mode'];
let mouse = null;
let busy = false;
let settings = {};
let battery = null;

function message(content = '', error = false) {
  ui.message.textContent = content;
  ui.message.dataset.error = error;
  ui.message.hidden = !content;
}

function syncControls() {
  const onboard = settings.mode && settings.mode.current !== 2;
  ui.connect.hidden = Boolean(mouse);
  ui.connect.disabled = busy || !supported;
  ui.disconnect.hidden = !mouse;
  ui.refresh.hidden = !mouse;
  ui.disconnect.disabled = ui.refresh.disabled = busy;
  for (const key of forms) {
    const select = ui[key];
    select.disabled = busy || !settings[key] || Boolean(key !== 'mode' && onboard);
    select.form.querySelector('button').disabled = select.disabled || Number(select.value) === settings[key]?.current;
  }
}

function render() {
  ui.status.textContent = mouse ? 'Conectado' : 'Desconectado';
  ui.status.dataset.online = Boolean(mouse);
  ui['device-name'].textContent = mouse?.name ?? 'Seu mouse, direto no navegador.';
  ui.description.textContent = mouse?.transport ?? 'Conecte seu mouse para ver a bateria e ajustar as configurações disponíveis.';
  ui.battery.textContent = battery?.percent != null ? battery.percent + '%' : battery?.approximate || '—';
  ui.charge.hidden = battery?.percent == null;
  if (!ui.charge.hidden) ui.charge.value = battery.percent;
  ui['battery-detail'].textContent = battery?.detail ?? (mouse ? 'Indisponível neste momento' : 'Aguardando conexão');
  ui['dpi-detail'].textContent = settings.dpi?.separateY ? 'DPI do eixo horizontal (X)' : 'DPI do sensor';
  ui['mode-form'].hidden = !settings.mode;
  ui['mode-note'].hidden = !settings.mode;
  for (const key of forms) {
    const setting = settings[key];
    const options = setting?.options.map(option => {
      if (key === 'dpi') return new Option(option + ' DPI', option);
      if (key === 'rate') return new Option(option.hz + ' Hz', option.id);
      return new Option(option.label, option.id);
    }) ?? [new Option(mouse ? 'Indisponível' : '—', '')];
    if (setting && !options.some(option => Number(option.value) === setting.current)) {
      const unknown = new Option('Valor não listado', setting.current);
      unknown.disabled = true;
      options.unshift(unknown);
    }
    ui[key].replaceChildren(...options);
    if (setting) ui[key].value = setting.current;
  }
  syncControls();
}

async function refresh(target) {
  const results = {};
  const failures = [];
  const operations = { battery: 'battery', mode: 'mode', dpi: 'dpi', rate: 'reportRate' };
  for (const [key, method] of Object.entries(operations)) {
    if (mouse !== target) return;
    try {
      results[key] = await target[method]();
    } catch {
      failures.push({ battery: 'bateria', mode: 'modo', dpi: 'DPI', rate: 'taxa' }[key]);
      if (key === 'mode') break;
    }
  }
  if (target !== mouse) return;
  battery = results.battery;
  settings = results;
  if (settings.mode) settings.mode.options = [{ id: 1, label: 'Memória interna' }, { id: 2, label: 'Host' }];
  render();
  if (failures.length) message('Falha ao ler ' + failures.join(', ') + '. Use Atualizar para tentar de novo.', true);
}

async function run(action) {
  if (busy) return;
  busy = true;
  syncControls();
  message();
  try {
    await action();
  } catch (error) {
    message(error.message || 'Falha de comunicação com o mouse.', true);
  } finally {
    busy = false;
    syncControls();
  }
}

function clearMouse() {
  mouse = null;
  settings = {};
  battery = null;
  render();
}

ui.connect.onclick = () => run(async () => {
  const devices = await navigator.hid.requestDevice({ filters: [{ vendorId }] });
  if (!devices.length) return;
  const compatible = devices.filter(supportsHidpp);
  if (!compatible.length) throw new Error('A opção selecionada não expõe o canal HID++. Selecione o receptor Logitech ou tente via cabo USB.');
  let lastError;
  for (const device of compatible) {
    const candidate = new Mouse(device);
    try {
      await candidate.identify();
    } catch (error) {
      lastError = error;
      await candidate.close().catch(() => {});
      continue;
    }
    mouse = candidate;
    render();
    await refresh(candidate);
    return;
  }
  throw lastError;
});

ui.refresh.onclick = () => run(() => refresh(mouse));
ui.disconnect.onclick = () => run(async () => {
  const target = mouse;
  clearMouse();
  await target.close();
});

for (const key of forms) {
  ui[key].onchange = syncControls;
  ui[key].form.onsubmit = event => {
    event.preventDefault();
    if (ui[key].form.querySelector('button').disabled) return;
    run(async () => {
      const target = mouse;
      const requested = Number(ui[key].value);
      const actual = await settings[key].set(requested);
      if (mouse !== target) return;
      await refresh(target);
      if (mouse === target && actual !== requested) {
        message('O mouse retornou um valor diferente do selecionado.', true);
      } else if (mouse === target && ui.message.hidden) {
        message('Ajuste confirmado pelo mouse.');
      }
    });
  };
}

navigator.hid?.addEventListener('disconnect', ({ device }) => {
  if (mouse?.device !== device) return;
  const target = mouse;
  clearMouse();
  target.close().catch(() => {});
  message('O mouse ou receptor foi desconectado.');
});

render();
if (!supported) message('Abra a página HTTPS no Chrome ou Edge para conectar via WebHID.', true);
