const profileLength = 255;
const chunkLength = 16;
const word = (bytes, offset = 0) => (bytes[offset] << 8) | bytes[offset + 1];
const split = value => [value >> 8, value & 255];
const equal = (first, second) => first.every((value, index) => value === second[index]);

function checksum(bytes) {
  let crc = 0xffff;
  for (const byte of bytes.subarray(0, -2)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  return crc;
}

async function readSector(mouse, index, sector) {
  const bytes = new Uint8Array(profileLength);
  for (let offset = 0; offset < profileLength; offset += chunkLength) {
    const start = Math.min(offset, profileLength - chunkLength);
    const chunk = await mouse.request(index, 0x50, [...split(sector), ...split(start)]);
    if (chunk.length !== chunkLength) throw new Error('Leitura incompleta da memória interna.');
    bytes.set(chunk, start);
  }
  return bytes;
}

async function writeSector(mouse, index, sector, bytes) {
  await mouse.request(index, 0x60, [...split(sector), 0, 0, ...split(bytes.length)], 4000);
  for (let offset = 0; offset < bytes.length; offset += chunkLength) {
    const chunk = new Uint8Array(chunkLength).fill(0xff);
    chunk.set(bytes.subarray(offset, offset + chunkLength));
    await mouse.request(index, 0x70, chunk, 4000);
  }
  await mouse.request(index, 0x80, [], 4000);
}

async function repairDirectory(mouse, index, sector, profileCount) {
  // This LIGHTSPEED receiver exposed a populated directory with a zero CRC
  // while the mouse ran the matching factory ROM profile.
  if (mouse.device.productId !== 0xc54d || profileCount !== 5) return false;
  const directory = await readSector(mouse, index, 0);
  const end = profileLength - 2;
  if (word(directory, end) !== 0 || checksum(directory) === 0) return false;

  for (let slot = 1; slot <= profileCount; slot++) {
    const offset = (slot - 1) * 4;
    if (word(directory, offset) !== slot || directory[offset + 2] !== Number(slot === sector)
      || ![0, 0xff].includes(directory[offset + 3])) return false;
  }
  if (word(directory, profileCount * 4) !== 0xffff) return false;

  const repaired = directory.slice();
  repaired.set(split(checksum(directory)), end);
  await writeSector(mouse, index, 0, repaired);
  if (!equal(await readSector(mouse, index, 0), repaired)) {
    throw new Error('O mouse não confirmou a correção do índice de perfis.');
  }
  return true;
}

export async function onboardProfile(mouse, dpi, rate) {
  if (!dpi || !rate?.extended) return null;
  const wireless = mouse.transport === 'Receptor USB';
  if (!wireless && mouse.device.productId !== 0xc09b) return null;
  const index = await mouse.feature(0x8100);
  if (!index) return null;
  const info = await mouse.request(index, 0x00);
  if (info[0] !== 1 || info[1] !== 7 || word(info, 7) !== profileLength || info[3] < 1 || info[3] > 5) return null;

  const getActive = async () => word(await mouse.request(index, 0x40));
  const locate = async () => {
    const active = await getActive();
    const directory = await readSector(mouse, index, 0);
    const entries = [];
    for (let offset = 0; offset < info[3] * 4; offset += 4) {
      const sector = word(directory, offset);
      if (sector === 0xffff) break;
      if (sector > 0 && sector < info[6]) entries.push({ sector, selected: directory[offset + 2] === 1 });
    }
    const exact = entries.find(entry => entry.sector === active);
    if (exact) return exact.sector;
    // Some firmware reports the factory ROM bank (0x01xx) while the directory
    // identifies the corresponding selected, writable user profile.
    const selected = entries.filter(entry => entry.selected);
    if (selected.length === 1 && (active === 0 || active === (0x100 | selected[0].sector))) return selected[0].sector;
    throw new Error('Não foi possível identificar um perfil gravável selecionado.');
  };

  const sector = await locate();
  const original = await readSector(mouse, index, sector);
  if (checksum(original) !== word(original, profileLength - 2)) throw new Error('O perfil interno não passou na verificação de integridade.');
  const stage = original[2];
  if (stage >= 5) throw new Error('O perfil interno tem um estágio de DPI inválido.');
  const xOffset = 4 + stage * 5;
  const rateOffset = wireless ? 0 : 1;
  const readDpi = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(xOffset, true);
  const rates = rate.options.filter(option => wireless || option.hz <= 1000);
  const dpiOptions = dpi.options;
  const currentDpi = readDpi(original);
  const currentRate = original[rateOffset];

  return {
    sector, currentDpi, currentRate, dpiOptions, rates, wireless,
    async save(nextDpi, nextRate) {
      if ((!dpiOptions.includes(nextDpi) && nextDpi !== currentDpi)
        || (!rates.some(option => option.id === nextRate) && nextRate !== currentRate)) {
        throw new Error('Selecione valores disponíveis para o mouse.');
      }
      if (await locate() !== sector) throw new Error('O perfil ativo mudou. Atualize o painel antes de salvar.');
      const storedBefore = await readSector(mouse, index, sector);
      if (!equal(storedBefore, original)) throw new Error('O perfil foi alterado. Atualize o painel antes de salvar.');
      const updated = original.slice();
      const view = new DataView(updated.buffer);
      view.setUint16(xOffset, nextDpi, true);
      // Keep equal axes equal; preserve an independently configured Y axis.
      if (view.getUint16(xOffset + 2, true) === currentDpi) view.setUint16(xOffset + 2, nextDpi, true);
      updated[rateOffset] = nextRate;
      updated.set(split(checksum(updated)), profileLength - 2);

      if (!equal(updated, original)) {
        try {
          await writeSector(mouse, index, sector, updated);
        } catch {
          // A timeout on the commit can occur after the flash write landed.
        }
        const stored = await readSector(mouse, index, sector);
        if (!equal(stored, updated)) {
          if (!equal(stored, original) && checksum(stored) !== word(stored, profileLength - 2)) {
            await writeSector(mouse, index, sector, original);
            if (!equal(await readSector(mouse, index, sector), original)) {
              throw new Error('Falha ao restaurar o perfil original. Atualize o painel para conferir a memória.');
            }
          }
          throw new Error('O mouse não confirmou a gravação do perfil.');
        }
      }

      try {
        const [mode] = await mouse.request(index, 0x20);
        if (mode !== 1) await mouse.request(index, 0x10, [1], 4000);
        try {
          await mouse.request(index, 0x30, split(sector), 4000);
        } catch (error) {
          const factoryProfile = await getActive() === (0x100 | sector);
          if (error.hidppCode !== 2 || !factoryProfile
            || !await repairDirectory(mouse, index, sector, info[3])) throw error;
          await mouse.request(index, 0x30, split(sector), 4000);
        }
        if ((await mouse.request(index, 0x20))[0] !== 1 || await getActive() !== sector) {
          throw new Error('Perfil não ativado.');
        }
      } catch (error) {
        throw new Error('Perfil salvo. Falha na ativação: ' + error.message);
      }
      try {
        const [activeStage] = await mouse.request(index, 0xb0);
        if (activeStage !== stage) await mouse.request(index, 0xc0, [stage]);
      } catch {
        throw new Error('Perfil salvo e ativo. O mouse não confirmou a seleção do estágio de DPI padrão.');
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        if (await rate.get().catch(() => null) === nextRate) return;
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw new Error('Perfil salvo e ativo. O mouse ainda não reportou a taxa selecionada nesta conexão.');
    },
  };
}
