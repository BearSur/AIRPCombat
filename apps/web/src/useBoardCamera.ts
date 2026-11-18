import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { isOnBoard, tileSize } from "./battle";
import type { Cell } from "./battle";

// 屏幕像素坐标。
type Point = {
  // 向右的像素距离。
  x: number;
  // 向下的像素距离。
  y: number;
};

// 地图左上角在视口内的位置和等比缩放倍率。
type Camera = {
  // 地图左上角的水平偏移。
  x: number;
  // 地图左上角的垂直偏移。
  y: number;
  // 相对地图基础尺寸的倍率。
  scale: number;
};

// 正在跟踪的一个鼠标按键或触点。
type TrackedPointer = {
  // 用于判断是否越过拖动阈值的起始位置。
  start: Point;
  // 上次事件的位置。
  current: Point;
  // 是否允许平移地图。
  canPan: boolean;
  // 是否已经转为拖动或捏合手势。
  moved: boolean;
};

// 点击与移动手势之间的阈值，单位是屏幕像素。
const dragThreshold = 7;

// 支持的缩放倍率范围。
const zoomRange = { min: 0.16, max: 2.8 };

// 将格子坐标转换为地图内的格子中心。
export function cellCenter({ x, y }: Cell): Point {
  return { x: (x + 0.5) * tileSize, y: (y + 0.5) * tileSize };
}

// 计算两点中心，用作双指捏合锚点。
function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// 在缩放或平移后保持锚点指向同一处地图。
function zoomFrom(camera: Camera, from: Point, to: Point, factor: number): Camera {
  const scale = Math.max(zoomRange.min, Math.min(zoomRange.max, camera.scale * factor));
  const ratio = scale / camera.scale;
  return { x: to.x - (from.x - camera.x) * ratio, y: to.y - (from.y - camera.y) * ratio, scale };
}

// 管理视口变换，将轻点转换为格子坐标，并屏蔽拖动末尾的轻点。
export function useBoardCamera(
  initialCell: Cell,
  onTap: (cell: Cell) => void,
  onHover: (cell: Cell | null) => void,
) {
  const viewport = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const currentCamera = useRef(camera);
  const pointers = useRef(new Map<number, TrackedPointer>());
  const [dragging, setDragging] = useState(false);

  // 同步更新镜头，下一次手势事件可以立即读取最新坐标。
  const update = useCallback((next: Camera) => {
    currentCamera.current = next;
    setCamera(next);
  }, []);

  // 将指定格子移到面板上方的视野中心，可恢复初始缩放。
  const focus = useCallback((cell: Cell, resetScale = false) => {
    const area = viewport.current;
    if (!area) return;

    const center = cellCenter(cell);
    const initialScale = Math.max(0.72, Math.min(1.5, area.clientWidth / 1200));
    const scale = resetScale ? initialScale : currentCamera.current.scale;
    update({
      x: area.clientWidth / 2 - center.x * scale,
      y: area.clientHeight * 0.45 - center.y * scale,
      scale,
    });
  }, [update]);

  useEffect(() => focus(initialCell, true), [focus, initialCell]);

  // 在窗口变化时保持视野中心相对地图的位置。
  useEffect(() => {
    const area = viewport.current;
    if (!area) return;

    let width = area.clientWidth;
    let height = area.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextWidth = area.clientWidth;
      const nextHeight = area.clientHeight;
      if (width === nextWidth && height === nextHeight) return;

      const view = currentCamera.current;
      update({
        ...view,
        x: view.x + (nextWidth - width) / 2,
        y: view.y + (nextHeight - height) * 0.45,
      });
      width = nextWidth;
      height = nextHeight;
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [update]);

  // 将客户端事件坐标转换为视口内坐标。
  const localPoint = useCallback((client: { clientX: number; clientY: number }): Point => {
    const bounds = viewport.current?.getBoundingClientRect();
    return { x: client.clientX - (bounds?.left ?? 0), y: client.clientY - (bounds?.top ?? 0) };
  }, []);

  // 反算鼠标或触点所指向的地图格。
  function cellAt(point: Point): Cell | null {
    const view = currentCamera.current;
    const cell = {
      x: Math.floor((point.x - view.x) / (view.scale * tileSize)),
      y: Math.floor((point.y - view.y) / (view.scale * tileSize)),
    };
    return isOnBoard(cell) ? cell : null;
  }

  useEffect(() => {
    const area = viewport.current;
    if (!area) return;

    // 鼠标滚轮与触控板缩放都以指针位置为锚点。
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1);
      const point = localPoint(event);
      update(zoomFrom(currentCamera.current, point, point, Math.exp(-pixels * 0.002)));
    };

    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
  }, [localPoint, update]);

  // 通过固定的镜头按钮给桌面和触屏提供同样的缩放入口。
  function zoomBy(factor: number) {
    const area = viewport.current;
    if (!area) return;

    const center = { x: area.clientWidth / 2, y: area.clientHeight * 0.45 };
    update(zoomFrom(currentCamera.current, center, center, factor));
    onHover(null);
  }

  // 捕获地图上的指针，确保即使拖到界面外也能收尾。
  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.button !== 0 && event.button !== 1) || pointers.current.size >= 2) return;

    const point = localPoint(event);
    pointers.current.set(event.pointerId, {
      start: point,
      current: point,
      canPan: event.pointerType !== "mouse" || event.button === 1,
      moved: false,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.button === 1) event.preventDefault();

    if (pointers.current.size > 1) {
      for (const pointer of pointers.current.values()) pointer.moved = true;
      setDragging(true);
      onHover(null);
    }
  }

  // 单指或中键拖动镜头，双指同时平移与缩放。
  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const point = localPoint(event);
    const pointer = pointers.current.get(event.pointerId);
    if (!pointer) {
      if (event.pointerType === "mouse") onHover(cellAt(point));
      return;
    }

    const previous = pointer.current;
    pointer.current = point;
    const other = [...pointers.current.values()].find(candidate => candidate !== pointer);
    const view = currentCamera.current;

    if (other) {
      const previousDistance = Math.hypot(previous.x - other.current.x, previous.y - other.current.y);
      const distance = Math.hypot(point.x - other.current.x, point.y - other.current.y);
      update(zoomFrom(
        view,
        midpoint(previous, other.current),
        midpoint(point, other.current),
        previousDistance > 1 ? distance / previousDistance : 1,
      ));
      return;
    }

    const wasMoving = pointer.moved;
    if (!wasMoving && Math.hypot(point.x - pointer.start.x, point.y - pointer.start.y) <= dragThreshold) return;

    pointer.moved = true;
    if (!pointer.canPan) return;

    const from = wasMoving ? previous : pointer.start;
    setDragging(true);
    onHover(null);
    update({ ...view, x: view.x + point.x - from.x, y: view.y + point.y - from.y });
  }

  // 清理释放或取消的指针，避免系统打断手势后保留拖动状态。
  function forgetPointer(pointerId: number) {
    pointers.current.delete(pointerId);
    if (pointers.current.size === 0) setDragging(false);
  }

  // 只有未移动的主按键或轻点才能操作棋子或格子。
  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const pointer = pointers.current.get(event.pointerId);
    forgetPointer(event.pointerId);
    if (!pointer || pointer.moved || event.button !== 0) return;

    const point = localPoint(event);
    if (Math.hypot(point.x - pointer.start.x, point.y - pointer.start.y) > dragThreshold) return;

    const cell = cellAt(point);
    if (cell) onTap(cell);
  }

  // 系统取消指针捕获时丢弃手势。
  function onPointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    forgetPointer(event.pointerId);
  }

  return { viewport, camera, dragging, focus, zoomBy, onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
}
