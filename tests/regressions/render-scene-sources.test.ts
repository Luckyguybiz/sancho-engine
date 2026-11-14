// DEFECTS A16, A17 · what the own renderer takes from the scene must match Studio. A16: the probe plan hides Hub.Stage
// and Battery_Film (hide_models), the own render still drew the stage beach ball in front of the camera. A17: meshes
// of the old text version 1.x keep texture v growing upwards, Leo's beanie came out black with the hair map on the cap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenPrefixes, isHiddenPath } from '@sancho/render/browser/hidden';
import { parseMesh } from '@sancho/assets/roblox-mesh';

test('A16: a hidden model hides its parts and lamps, and nothing with a similar name', () => {
  const h = hiddenPrefixes(['PriceFilm', 'Battery_Film', 'Hub.Stage', ' ']);
  assert.deepEqual(h, ['Workspace.PriceFilm', 'Workspace.Battery_Film', 'Workspace.Hub.Stage']);
  assert.ok(isHiddenPath('Workspace.Hub.Stage.beach_ball.Beach Ball', h));
  assert.ok(isHiddenPath('Workspace.Battery_Film.Full_Sets.Full_Generator_Room.Ceiling_Light.PointLight', h));
  assert.ok(isHiddenPath('Workspace.Hub.Stage', h));
  assert.ok(!isHiddenPath('Workspace.Hub.StageLights.Lamp', h));
  assert.ok(!isHiddenPath('Workspace.Hub.Zones.city.Set.Stage', h));
  assert.ok(!isHiddenPath(undefined, h));
  assert.ok(!isHiddenPath('Workspace.Hub.Stage.x', hiddenPrefixes([])));
});

test('A17: texture v of a 1.x mesh is stored downwards like 2.00 and later', async () => {
  // one triangle with uv (0,0), (1,0), (0,1) in the file
  const v1 = await parseMesh(Buffer.from('version 1.01\n1\n[0,0,0][0,0,1][0,0,0][1,0,0][0,0,1][1,0,0][0,1,0][0,0,1][0,1,0]', 'latin1'));
  assert.deepEqual([...v1.uvs!], [0, 1, 1, 1, 0, 0]);
});
