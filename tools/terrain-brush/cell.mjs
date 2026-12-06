export function inspectCell(map, x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= map.width || y < 0 || y >= map.height) {
    throw new Error(`地图 ${map.id} 坐标 (${x}, ${y}) 越界或无效`);
  }
  const matches = cell => cell.x === x && cell.y === y;
  const elevations = map.elevations ?? [];
  return {
    x, y, height: elevations.findLast(matches)?.height ?? 0,
    surfaces: (map.surfaces ?? []).filter(surface => surface.cells.some(matches)),
    props: (map.props ?? []).filter(prop => matches(prop.gridPosition)),
  };
}
