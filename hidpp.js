export const vendorId = 0x046d;
const longReport = 0x11;
const shortReport = 0x10;
const word = (bytes, offset = 0) => bytes[offset] * 256 + bytes[offset + 1];
const split = value => [value >> 8, value & 255];

export function supportsHidpp(device) {
  const reports = (collections, property) => collections.flatMap(collection => [
    ...(collection[property] ?? []).map(report => report.reportId),
    ...reports(collection.children ?? [], property),
  ]);
  return device.vendorId === vendorId
    && reports(device.collections, 'inputReports').includes(longReport)
    && reports(device.collections, 'outputReports').includes(longReport);
}

export class Mouse {
  constructor(device) {
    this.device = device;
    this.features = new Map();
    this.softwareId = 7;
  }

  async request(index, fn, params = [], timeoutMs = 1100) {
    if (this.pending) throw new Error('O mouse já está processando um comando.');
    const address = this.address;
    this.softwareId = (this.softwareId % 15) + 1;
    const command = fn | this.softwareId;
    const packet = new Uint8Array(19);
    packet.set([address, index, command, ...params]);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        this.device.removeEventListener('inputreport', receive);
        this.pending = null;
      };
      const fail = error => {
        cleanup();
        reject(error);
      };
      const receive = ({ reportId, data }) => {
        if (![longReport, shortReport].includes(reportId) || data.byteLength < 5) return;
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        if (bytes[0] !== address && !(address === 255 && bytes[0] === 0)) return;
        if ([0xff, 0x8f].includes(bytes[1]) && bytes[2] === index && bytes[3] === command) {
          const error = new Error('O mouse recusou o comando (HID++ ' + bytes[4] + ').');
          error.hidppCode = bytes[4];
          fail(error);
        } else if (bytes[1] === index && bytes[2] === command) {
          cleanup();
          resolve(bytes.slice(3));
        }
      };
      const timeout = setTimeout(() => fail(new Error('O mouse não respondeu.')), timeoutMs);
      this.pending = fail;
      this.device.addEventListener('inputreport', receive);
      this.device.sendReport(longReport, packet).catch(error => {
        if (this.pending === fail) fail(error);
      });
    });
  }

  async identify() {
    await this.device.open();
    const receiver = this.device.productId === 0xc54d || /receiver|unifying|bolt|dongle/i.test(this.device.productName);
    const addresses = receiver ? [1, 2, 3, 4, 5, 6] : [255, 1, 2];
    for (const address of addresses) {
      this.address = address;
      this.features.clear();
      try {
        const version = await this.request(0, 0x10, [0, 0, 0xa5]);
        if (version[0] < 2 || version[2] !== 0xa5) continue;
        const nameFeature = await this.feature(0x0005);
        if (!nameFeature || (await this.request(nameFeature, 0x20))[0] !== 3) continue;
        const [length] = await this.request(nameFeature, 0);
        const name = new Uint8Array(length);
        for (let offset = 0; offset < length;) {
          const part = (await this.request(nameFeature, 0x10, [offset])).slice(0, length - offset);
          name.set(part, offset);
          offset += part.length;
        }
        this.name = new TextDecoder().decode(name).trim() || this.device.productName;
        this.transport = receiver || address !== 255 ? 'Receptor USB' : 'Conexão direta';
        return;
      } catch {
        if (!this.device.opened) break;
      }
    }
    throw new Error('Nenhum mouse HID++ 2.0 respondeu. Ligue o mouse e confirme que ele está pareado.');
  }

  async feature(code) {
    if (!this.features.has(code)) {
      this.features.set(code, (await this.request(0, 0, split(code)))[0]);
    }
    return this.features.get(code);
  }

  async battery() {
    const unified = await this.feature(0x1004);
    const status = unified ? 0 : await this.feature(0x1000);
    if (unified || status) {
      const [level, approximate, state] = await this.request(unified || status, unified ? 0x10 : 0);
      const labels = { 1: 'Crítica', 2: 'Baixa', 4: 'Boa', 8: 'Cheia' };
      return {
        percent: level > 0 && level <= 100 ? level : null,
        detail: ['Em uso', 'Carregando', 'Carregando', 'Carga completa', 'Carregando'][state] ?? 'Nível informado pelo mouse',
        approximate: unified ? labels[approximate] : null,
      };
    }
    const voltage = await this.feature(0x1001);
    if (!voltage) return null;
    const data = await this.request(voltage, 0);
    return { percent: null, approximate: word(data) + ' mV', detail: data[2] & 128 ? 'Carregando' : 'Tensão da bateria' };
  }

  async dpi() {
    const extended = await this.feature(0x2202);
    const index = extended || await this.feature(0x2201);
    if (!index) return null;
    const read = extended ? 0x50 : 0x20;
    const write = extended ? 0x60 : 0x30;
    const flags = extended ? (await this.request(index, 0x10, [0]))[2] : 0;
    const get = () => this.request(index, read, [0]);
    const choices = async axis => {
      const bytes = [];
      for (let page = 0; page < (extended ? 32 : 1); page++) {
        const chunk = await this.request(index, extended ? 0x20 : 0x10, extended ? [0, axis, page] : [0]);
        bytes.push(...chunk.slice(extended ? 3 : 1));
        if (bytes.at(-2) === 0 && bytes.at(-1) === 0) break;
      }
      const values = [];
      for (let offset = 0; offset + 1 < bytes.length; offset += 2) {
        const value = word(bytes, offset);
        if (!value) break;
        if ((value >> 13) !== 7) {
          values.push(value);
          continue;
        }
        const step = value & 0x1fff;
        const end = word(bytes, offset + 2);
        if (!step || !values.length || !(end > values.at(-1)) || end >= 0xe000) throw new Error('Faixa de DPI inválida.');
        for (let next = values.at(-1) + step; next <= end; next += step) values.push(next);
        offset += 2;
      }
      return values;
    };
    const options = await choices(0);
    if (!options.length) return null;
    const setX = async value => {
      if (!options.includes(value)) throw new Error('DPI fora da faixa suportada.');
      const current = await get();
      const y = flags & 1 ? word(current, 5) || word(current, 7) : 0;
      const lod = flags & 2 ? current[9] : 0;
      if ((flags & 1 && !y) || lod > 3 || lod === undefined) throw new Error('Não foi possível preservar os outros ajustes do sensor.');
      await this.request(index, write, extended ? [0, ...split(value), ...split(y), lod] : [0, ...split(value)]);
      const updated = await get();
      return word(updated, 1) || word(updated, 3);
    };
    const initial = await get();
    return { options, current: word(initial, 1) || word(initial, 3), set: setX, separateY: Boolean(flags & 1), lod: flags & 2 ? initial[9] : null };
  }

  async reportRate() {
    const extended = await this.feature(0x8061);
    const index = extended || await this.feature(0x8060);
    if (!index) return null;
    // 0x8061 addresses the cable (0) and the LIGHTSPEED link (1) separately.
    const link = this.transport === 'Receptor USB' ? 1 : 0;
    const params = extended ? [link] : [];
    const data = await this.request(index, extended ? 0x10 : 0, params);
    let mask = extended ? word(data) : data[0];
    if (extended && [0xc54d, 0xc09b].includes(this.device.productId)) {
      try {
        const perLink = word(await this.request(index, 0x00, params));
        if (perLink) mask = perLink;
      } catch {
        // Some firmware only implements the list on function 0x10.
      }
    }
    const intervals = extended ? [8, 4, 2, 1, .5, .25, .125] : [1, 2, 3, 4, 5, 6, 7, 8];
    const options = intervals.map((interval, bit) => ({ id: extended ? bit : bit + 1, hz: Math.round(1000 / interval), bit }))
      .filter(option => mask & (1 << option.bit)).sort((a, b) => a.hz - b.hz);
    if (!options.length) return null;
    const get = async () => (await this.request(index, extended ? 0x20 : 0x10, params))[0];
    return {
      options, extended: Boolean(extended), current: await get(), get, set: async value => {
        if (!options.some(option => option.id === value)) throw new Error('Taxa fora da faixa suportada.');
        await this.request(index, extended ? 0x30 : 0x20, [value]);
        return get();
      },
    };
  }

  async mode() {
    const index = await this.feature(0x8100);
    if (!index) return null;
    const get = async () => (await this.request(index, 0x20))[0];
    return {
      current: await get(), set: async value => {
        if (![1, 2].includes(value)) throw new Error('Modo inválido.');
        await this.request(index, 0x10, [value]);
        return get();
      },
    };
  }

  async close() {
    this.pending?.(new Error('Mouse desconectado.'));
    if (this.device.opened) await this.device.close();
  }
}
