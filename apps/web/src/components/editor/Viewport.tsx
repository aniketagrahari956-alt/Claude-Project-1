'use client';
/**
 * The editor's 3D viewport. Rendering strategy for large scenes:
 *  - unselected buildings and roads are merged per 400 m chunk into a single
 *    draw call each (picking maps faceIndex back to object ids);
 *  - trees use instancing;
 *  - selected objects are pulled out of the merged meshes and rendered
 *    individually so TransformControls can manipulate them;
 *  - imported glTF models use distance-based LOD (bounding box proxy when far).
 */
import { solarPosition, sunDirection } from '@dt/shared';
import { Grid, Html, Line, OrbitControls, TransformControls, useGLTF } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { memo, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { get } from '@/lib/api';
import {
  buildingColor,
  buildingGeometry,
  centreLine,
  CHUNK_SIZE,
  chunkKey,
  createTerrainSampler,
  idForFace,
  mergeBuildings,
  roadGeometry,
  zoneGeometry,
} from '@/lib/geometry';
import { realtime } from '@/lib/realtime';
import type { SceneObject, Sensor } from '@/lib/types';
import { chunksAround, useEditor } from '@/stores/editor';
import { useSimView } from '@/stores/simView';

type HeightFn = (x: number, z: number) => number;
interface TerrainData {
  mode: string;
  size: number;
  resolution: number;
  heights: number[];
  color: string;
}

const SELECT_COLOR = '#2ee6d6';
const isClick = (e: ThreeEvent<MouseEvent>) => e.delta < 5;

// ---------------------------------------------------------------- terrain

function Terrain({ data, onGround }: { data: TerrainData | null; onGround: (p: THREE.Vector3, e: ThreeEvent<MouseEvent>) => void }) {
  const size = data?.size ?? 2000;
  const geom = useMemo(() => {
    const n = data?.resolution ?? 2;
    const g = new THREE.PlaneGeometry(size, size, n - 1, n - 1);
    g.rotateX(-Math.PI / 2);
    if (data && data.heights.length === n * n) {
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      // PlaneGeometry rows run from -z (top) to +z after rotation, matching heights[r*n+c]
      for (let i = 0; i < pos.count; i++) pos.setY(i, data.heights[i] ?? 0);
      pos.needsUpdate = true;
      g.computeVertexNormals();
    }
    return g;
  }, [data, size]);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <mesh
      geometry={geom}
      receiveShadow
      onClick={(e) => {
        if (!isClick(e)) return;
        e.stopPropagation();
        onGround(e.point, e);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        useEditor.getState().finishDrawing();
      }}
      name="terrain"
    >
      <meshStandardMaterial color={data?.color ?? '#1d2a2f'} roughness={0.95} metalness={0} />
    </mesh>
  );
}

// ---------------------------------------------------------------- merged chunks

function useMergedPick(ranges: { start: number; end: number; id: string }[]) {
  return (e: ThreeEvent<MouseEvent>) => {
    if (!isClick(e) || e.faceIndex == null) return;
    const s = useEditor.getState();
    if (s.tool !== 'select' && s.tool !== 'translate' && s.tool !== 'rotate' && s.tool !== 'scale') return;
    e.stopPropagation();
    const id = idForFace(ranges, e.faceIndex);
    if (id) s.select(id, e.shiftKey || e.ctrlKey || e.metaKey);
  };
}

const BuildingChunk = memo(function BuildingChunk({ objs, heightAt, shadows }: { objs: SceneObject[]; heightAt: HeightFn; shadows: boolean }) {
  const merged = useMemo(() => mergeBuildings(objs, heightAt), [objs, heightAt]);
  useEffect(() => () => merged?.geometry.dispose(), [merged]);
  const onClick = useMergedPick(merged?.ranges ?? []);
  if (!merged) return null;
  return (
    <mesh geometry={merged.geometry} castShadow={shadows} receiveShadow onClick={onClick}>
      <meshStandardMaterial vertexColors roughness={0.75} metalness={0.05} />
    </mesh>
  );
}, chunkPropsEqual);

function chunkPropsEqual(a: { objs: SceneObject[]; heightAt: HeightFn; shadows?: boolean }, b: { objs: SceneObject[]; heightAt: HeightFn; shadows?: boolean }) {
  if (a.heightAt !== b.heightAt || a.shadows !== b.shadows || a.objs.length !== b.objs.length) return false;
  for (let i = 0; i < a.objs.length; i++) if (a.objs[i] !== b.objs[i]) return false;
  return true;
}

function roadWidth(o: SceneObject) {
  const lanes = Number(o.properties.lanes ?? 2) || 2;
  return Number(o.properties.width ?? lanes * 3.5) || lanes * 3.5;
}

const RoadChunk = memo(function RoadChunk({ objs, heightAt }: { objs: SceneObject[]; heightAt: HeightFn }) {
  const data = useMemo(() => {
    const geoms: THREE.BufferGeometry[] = [];
    const ranges: { start: number; end: number; id: string }[] = [];
    const lines: number[] = [];
    let tri = 0;
    for (const o of objs) {
      if (!o.geometry || o.geometry.length < 2) continue;
      const g = roadGeometry(o.geometry, roadWidth(o)).toNonIndexed();
      drape(g, heightAt, 0.05);
      const n = g.getAttribute('position').count / 3;
      ranges.push({ start: tri, end: tri + n, id: o.id });
      tri += n;
      g.deleteAttribute('uv');
      geoms.push(g);
      const cl = centreLine(o.geometry);
      for (let i = 0; i < cl.length; i += 3) lines.push(cl[i]!, heightAt(cl[i]!, cl[i + 2]!) + 0.09, cl[i + 2]!);
    }
    if (!geoms.length) return null;
    const merged = mergeAll(geoms);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    return { geometry: merged, ranges, lines: lg };
  }, [objs, heightAt]);
  useEffect(
    () => () => {
      data?.geometry.dispose();
      data?.lines.dispose();
    },
    [data],
  );
  const onClick = useMergedPick(data?.ranges ?? []);
  if (!data) return null;
  return (
    <group>
      <mesh geometry={data.geometry} receiveShadow onClick={onClick}>
        <meshStandardMaterial color="#2a3238" roughness={0.9} />
      </mesh>
      <lineSegments geometry={data.lines}>
        <lineBasicMaterial color="#c7b46a" transparent opacity={0.7} />
      </lineSegments>
    </group>
  );
}, chunkPropsEqual);

function mergeAll(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of geoms) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  let off = 0;
  for (const g of geoms) {
    const a = g.getAttribute('position').array as Float32Array;
    pos.set(a, off);
    off += a.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

function drape(g: THREE.BufferGeometry, heightAt: HeightFn, lift: number) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)) + lift);
  pos.needsUpdate = true;
}

// ---------------------------------------------------------------- trees (instanced)

const trunkGeom = new THREE.CylinderGeometry(0.2, 0.3, 1, 6).translate(0, 0.5, 0);
const crownGeom = new THREE.IcosahedronGeometry(1, 0);
const coneGeom = new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0);

function Trees({ objs, heightAt }: { objs: SceneObject[]; heightAt: HeightFn }) {
  const broad = useMemo(() => objs.filter((o) => o.properties.species !== 'conifer'), [objs]);
  const conif = useMemo(() => objs.filter((o) => o.properties.species === 'conifer'), [objs]);
  return (
    <>
      <TreeInstances objs={broad} heightAt={heightAt} crown={crownGeom} crownColor="#3f7a4a" conifer={false} />
      <TreeInstances objs={conif} heightAt={heightAt} crown={coneGeom} crownColor="#2f5e3d" conifer />
    </>
  );
}

function TreeInstances({ objs, heightAt, crown, crownColor, conifer }: { objs: SceneObject[]; heightAt: HeightFn; crown: THREE.BufferGeometry; crownColor: string; conifer: boolean }) {
  const trunks = useRef<THREE.InstancedMesh>(null);
  const crowns = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    objs.forEach((o, i) => {
      const h = (Number(o.properties.height ?? 8) || 8) * o.scale[1];
      const y = heightAt(o.position[0], o.position[2]) + o.position[1];
      m.compose(new THREE.Vector3(o.position[0], y, o.position[2]), q, new THREE.Vector3(1, h * 0.4, 1));
      trunks.current?.setMatrixAt(i, m);
      const r = h * (conifer ? 0.22 : 0.3) * o.scale[0];
      if (conifer) m.compose(new THREE.Vector3(o.position[0], y + h * 0.25, o.position[2]), q, new THREE.Vector3(r, h * 0.8, r));
      else m.compose(new THREE.Vector3(o.position[0], y + h * 0.62, o.position[2]), q, new THREE.Vector3(r, r * 1.1, r));
      crowns.current?.setMatrixAt(i, m);
    });
    for (const ref of [trunks, crowns]) {
      if (!ref.current) continue;
      ref.current.count = objs.length;
      ref.current.instanceMatrix.needsUpdate = true;
      ref.current.computeBoundingSphere();
    }
  }, [objs, heightAt, conifer]);
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (!isClick(e) || e.instanceId == null) return;
    const s = useEditor.getState();
    if (s.tool === 'place' || s.tool === 'road' || s.tool === 'zone' || s.tool === 'measure') return;
    e.stopPropagation();
    const o = objs[e.instanceId];
    if (o) s.select(o.id, e.shiftKey || e.ctrlKey || e.metaKey);
  };
  const cap = Math.max(1, objs.length);
  return (
    <>
      <instancedMesh key={`t${cap}`} ref={trunks} args={[trunkGeom, undefined, cap]} castShadow onClick={onClick}>
        <meshStandardMaterial color="#5b4636" />
      </instancedMesh>
      <instancedMesh key={`c${cap}`} ref={crowns} args={[crown, undefined, cap]} castShadow onClick={onClick}>
        <meshStandardMaterial color={crownColor} flatShading roughness={0.9} />
      </instancedMesh>
    </>
  );
}

// ---------------------------------------------------------------- individual objects

function ObjectBody({ o, selected, shadows }: { o: SceneObject; selected: boolean; shadows: boolean }) {
  const emissive = selected ? SELECT_COLOR : '#000000';
  const ei = selected ? 0.35 : 0;
  switch (o.type) {
    case 'BUILDING':
      return <BuildingBody o={o} emissive={emissive} ei={ei} shadows={shadows} />;
    case 'TREE': {
      const h = Number(o.properties.height ?? 8) || 8;
      const conifer = o.properties.species === 'conifer';
      return (
        <group>
          <mesh geometry={trunkGeom} scale={[1, h * 0.4, 1]} castShadow>
            <meshStandardMaterial color="#5b4636" emissive={emissive} emissiveIntensity={ei} />
          </mesh>
          {conifer ? (
            <mesh geometry={coneGeom} position={[0, h * 0.25, 0]} scale={[h * 0.22, h * 0.8, h * 0.22]} castShadow>
              <meshStandardMaterial color="#2f5e3d" flatShading emissive={emissive} emissiveIntensity={ei} />
            </mesh>
          ) : (
            <mesh geometry={crownGeom} position={[0, h * 0.62, 0]} scale={h * 0.3} castShadow>
              <meshStandardMaterial color="#3f7a4a" flatShading emissive={emissive} emissiveIntensity={ei} />
            </mesh>
          )}
        </group>
      );
    }
    case 'MARKER':
      return (
        <group>
          <mesh position={[0, 3, 0]}>
            <coneGeometry args={[1.2, 3, 4]} />
            <meshStandardMaterial color={o.color ?? '#fbbf24'} emissive={selected ? SELECT_COLOR : (o.color ?? '#fbbf24')} emissiveIntensity={0.4} />
          </mesh>
          <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.4, 2, 24]} />
            <meshBasicMaterial color={o.color ?? '#fbbf24'} transparent opacity={0.6} />
          </mesh>
        </group>
      );
    case 'MODEL':
      return o.assetId ? (
        <Suspense fallback={<PropBox color="#6b7b8c" emissive={emissive} ei={ei} />}>
          <ModelLod assetId={o.assetId} emissive={emissive} />
        </Suspense>
      ) : (
        <PropBox color="#6b7b8c" emissive={emissive} ei={ei} />
      );
    case 'SENSOR':
      return (
        <mesh position={[0, 1.5, 0]}>
          <octahedronGeometry args={[1]} />
          <meshStandardMaterial color="#38bdf8" emissive={emissive} emissiveIntensity={ei} />
        </mesh>
      );
    default:
      return <PropShape o={o} emissive={emissive} ei={ei} />;
  }
}

function BuildingBody({ o, emissive, ei, shadows }: { o: SceneObject; emissive: string; ei: number; shadows: boolean }) {
  const g = useMemo(() => buildingGeometry(o.building?.footprint, o.building?.height ?? 14), [o.building?.footprint, o.building?.height]);
  useEffect(() => () => g.dispose(), [g]);
  return (
    <mesh geometry={g} castShadow={shadows} receiveShadow>
      <meshStandardMaterial color={buildingColor(o)} emissive={emissive} emissiveIntensity={ei} roughness={0.7} />
    </mesh>
  );
}

function PropBox({ color, emissive, ei, size = [2, 2, 2] }: { color: string; emissive: string; ei: number; size?: [number, number, number] }) {
  return (
    <mesh position={[0, size[1] / 2, 0]} castShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} emissive={emissive} emissiveIntensity={ei} />
    </mesh>
  );
}

function PropShape({ o, emissive, ei }: { o: SceneObject; emissive: string; ei: number }) {
  const kind = String(o.properties.kind ?? 'box');
  const color = o.color ?? '#8a96a3';
  const h = Number(o.properties.height ?? 0) || 0;
  if (kind === 'streetlight')
    return (
      <group>
        <mesh position={[0, (h || 8) / 2, 0]} castShadow>
          <cylinderGeometry args={[0.12, 0.15, h || 8, 6]} />
          <meshStandardMaterial color="#59636d" emissive={emissive} emissiveIntensity={ei} />
        </mesh>
        <mesh position={[0, h || 8, 0]}>
          <sphereGeometry args={[0.4, 8, 8]} />
          <meshStandardMaterial color="#fff4c2" emissive="#ffe28a" emissiveIntensity={1.2} />
        </mesh>
      </group>
    );
  if (kind === 'tank')
    return (
      <mesh position={[0, (h || 12) / 2, 0]} castShadow>
        <cylinderGeometry args={[0.5, 0.5, h || 12, 20]} />
        <meshStandardMaterial color={o.color ?? '#9aa6b2'} emissive={emissive} emissiveIntensity={ei} metalness={0.4} roughness={0.4} />
      </mesh>
    );
  if (kind === 'vehicle') return <PropBox color={o.color ?? '#f59e0b'} emissive={emissive} ei={ei} size={[2, 1.6, 4.5]} />;
  if (kind === 'bench') return <PropBox color={o.color ?? '#7c5f3f'} emissive={emissive} ei={ei} size={[2, 0.6, 0.6]} />;
  if (kind === 'busstop') return <PropBox color={o.color ?? '#38bdf8'} emissive={emissive} ei={ei} size={[4, 2.6, 1.4]} />;
  if (kind === 'substation') return <PropBox color={color} emissive={emissive} ei={ei} size={[1, h || 4, 1]} />;
  return <PropBox color={color} emissive={emissive} ei={ei} />;
}

/** glTF model with a simple two-level LOD: full model near, bounding-box proxy far. */
function ModelLod({ assetId, emissive }: { assetId: string; emissive: string }) {
  const gltf = useGLTF(`/api/assets/${assetId}/file`);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const box = useMemo(() => new THREE.Box3().setFromObject(scene), [scene]);
  const size = useMemo(() => box.getSize(new THREE.Vector3()), [box]);
  const center = useMemo(() => box.getCenter(new THREE.Vector3()), [box]);
  const group = useRef<THREE.Group>(null);
  const [far, setFar] = useState(false);
  const { camera } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (!group.current) return;
    group.current.getWorldPosition(tmp);
    const d = tmp.distanceTo(camera.position);
    const threshold = Math.max(150, size.length() * 25);
    if (d > threshold !== far) setFar(d > threshold);
  });
  useEffect(() => {
    scene.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && 'emissive' in mat) mat.emissive = new THREE.Color(emissive);
      }
    });
  }, [scene, emissive]);
  return (
    <group ref={group}>
      {far ? (
        <mesh position={center}>
          <boxGeometry args={[size.x, size.y, size.z]} />
          <meshStandardMaterial color="#7d8a97" />
        </mesh>
      ) : (
        <primitive object={scene} />
      )}
    </group>
  );
}

function IndividualObject({ o, heightAt, selected, shadows }: { o: SceneObject; heightAt: HeightFn; selected: boolean; shadows: boolean }) {
  const base = heightAt(o.position[0], o.position[2]);
  return (
    <group
      position={[o.position[0], o.position[1] + base, o.position[2]]}
      rotation={[o.rotation[0], o.rotation[1], o.rotation[2]]}
      scale={o.scale}
      onClick={(e) => {
        if (!isClick(e)) return;
        const s = useEditor.getState();
        if (s.tool === 'place' || s.tool === 'road' || s.tool === 'zone' || s.tool === 'measure') return;
        e.stopPropagation();
        s.select(o.id, e.shiftKey || e.ctrlKey || e.metaKey);
      }}
      userData={{ id: o.id }}
    >
      <ObjectBody o={o} selected={selected} shadows={shadows} />
    </group>
  );
}

function Zone({ o, selected, heightAt }: { o: SceneObject; selected: boolean; heightAt: HeightFn }) {
  const g = useMemo(() => {
    const geo = zoneGeometry(o.geometry ?? []);
    drape(geo, heightAt, 0.04);
    return geo;
  }, [o.geometry, heightAt]);
  useEffect(() => () => g.dispose(), [g]);
  const outline = useMemo(() => {
    const pts = (o.geometry ?? []).map((p) => new THREE.Vector3(p.x, heightAt(p.x, p.z) + 0.1, p.z));
    if (pts[0]) pts.push(pts[0].clone());
    return pts;
  }, [o.geometry, heightAt]);
  return (
    <group
      onClick={(e) => {
        if (!isClick(e)) return;
        const s = useEditor.getState();
        if (s.tool === 'place' || s.tool === 'road' || s.tool === 'zone' || s.tool === 'measure') return;
        e.stopPropagation();
        s.select(o.id, e.shiftKey);
      }}
    >
      <mesh geometry={g}>
        <meshBasicMaterial color={o.color ?? '#2ee6d6'} transparent opacity={selected ? 0.32 : 0.16} depthWrite={false} />
      </mesh>
      {outline.length > 2 && <Line points={outline} color={selected ? SELECT_COLOR : (o.color ?? '#2ee6d6')} lineWidth={selected ? 2.5 : 1.2} />}
    </group>
  );
}

function SelectedRoad({ o, heightAt }: { o: SceneObject; heightAt: HeightFn }) {
  const g = useMemo(() => {
    const geo = roadGeometry(o.geometry ?? [], roadWidth(o));
    drape(geo, heightAt, 0.07);
    return geo;
  }, [o, heightAt]);
  useEffect(() => () => g.dispose(), [g]);
  return (
    <group>
      <mesh geometry={g}>
        <meshStandardMaterial color="#2a3238" emissive={SELECT_COLOR} emissiveIntensity={0.35} />
      </mesh>
      {(o.geometry ?? []).map((p, i) => (
        <mesh key={i} position={[p.x, heightAt(p.x, p.z) + 0.4, p.z]}>
          <sphereGeometry args={[0.8, 10, 10]} />
          <meshBasicMaterial color={SELECT_COLOR} />
        </mesh>
      ))}
    </group>
  );
}

/** Movement path preview for objects that carry a waypoint path. */
function PathPreview({ o, heightAt }: { o: SceneObject; heightAt: HeightFn }) {
  const path = o.properties.path as { x: number; z: number }[] | undefined;
  if (!Array.isArray(path) || path.length < 2) return null;
  return <Line points={path.map((p) => [p.x, heightAt(p.x, p.z) + 0.5, p.z] as [number, number, number])} color="#a78bfa" lineWidth={1.5} dashed dashSize={2} gapSize={1.5} />;
}

// ---------------------------------------------------------------- transform gizmo

function Gizmo({ o, heightAt }: { o: SceneObject; heightAt: HeightFn }) {
  const tool = useEditor((s) => s.tool);
  const snap = useEditor((s) => s.snap);
  const ref = useRef<THREE.Group>(null);
  const [target, setTarget] = useState<THREE.Group | null>(null);
  const isPoly = o.type === 'ROAD' || o.type === 'ZONE';
  const mode = tool === 'rotate' ? 'rotate' : tool === 'scale' ? 'scale' : 'translate';
  const base = heightAt(o.position[0], o.position[2]);
  useEffect(() => setTarget(ref.current), []);
  useEffect(() => {
    // reset gizmo pose whenever the stored object changes (undo, inspector edit)
    const g = ref.current;
    if (!g) return;
    g.position.set(o.position[0], o.position[1] + base, o.position[2]);
    g.rotation.set(o.rotation[0], o.rotation[1], o.rotation[2]);
    g.scale.set(o.scale[0], o.scale[1], o.scale[2]);
  }, [o, base]);
  const commit = () => {
    const g = ref.current;
    if (!g) return;
    const s = useEditor.getState();
    if (!s.isEditable(o.id)) return;
    const newY = g.position.y - heightAt(g.position.x, g.position.z);
    const position: [number, number, number] = [round(g.position.x), round(Math.max(-500, newY)), round(g.position.z)];
    if (isPoly) {
      const dx = position[0] - o.position[0];
      const dz = position[2] - o.position[2];
      if (Math.abs(dx) < 1e-3 && Math.abs(dz) < 1e-3) return;
      s.update(
        o.id,
        { position: [position[0], o.position[1], position[2]], geometry: (o.geometry ?? []).map((p) => ({ x: round(p.x + dx), z: round(p.z + dz) })) },
        `Move ${o.name}`,
      );
      return;
    }
    s.update(
      o.id,
      {
        position,
        rotation: [round(g.rotation.x, 4), round(g.rotation.y, 4), round(g.rotation.z, 4)],
        scale: [round(Math.max(0.01, g.scale.x), 3), round(Math.max(0.01, g.scale.y), 3), round(Math.max(0.01, g.scale.z), 3)],
      },
      `${mode === 'translate' ? 'Move' : mode === 'rotate' ? 'Rotate' : 'Scale'} ${o.name}`,
    );
  };
  const editable = useEditor((s) => s.isEditable(o.id));
  const showGizmo = editable && (tool === 'translate' || tool === 'rotate' || tool === 'scale') && !(isPoly && mode !== 'translate');
  return (
    <>
      <group ref={ref} position={[o.position[0], o.position[1] + base, o.position[2]]} rotation={o.rotation} scale={o.scale}>
        {isPoly ? (
          <group position={[-o.position[0], -(o.position[1] + base), -o.position[2]]}>
            {o.type === 'ROAD' ? <SelectedRoad o={o} heightAt={heightAt} /> : <Zone o={o} selected heightAt={heightAt} />}
          </group>
        ) : (
          <ObjectBody o={o} selected shadows />
        )}
      </group>
      {showGizmo && target && (
        <TransformControls
          object={target}
          mode={mode}
          translationSnap={snap || null}
          rotationSnap={snap ? Math.PI / 12 : null}
          showY={mode !== 'translate' || o.type === 'MARKER' || o.type === 'MODEL' || o.type === 'PROP'}
          onMouseUp={commit}
          size={0.8}
        />
      )}
      <PathPreview o={o} heightAt={heightAt} />
    </>
  );
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------- scene content

function SceneContent({ heightAt }: { heightAt: HeightFn }) {
  const objects = useEditor((s) => s.objects);
  const selected = useEditor((s) => s.selected);
  const hidden = useEditor((s) => s.hiddenLayers);
  const shadows = useEditor((s) => s.view.shadows);

  const groups = useMemo(() => {
    const sel = new Set(selected);
    const buildings = new Map<string, SceneObject[]>();
    const roads = new Map<string, SceneObject[]>();
    const trees: SceneObject[] = [];
    const singles: SceneObject[] = [];
    const zones: SceneObject[] = [];
    const selectedObjs: SceneObject[] = [];
    for (const o of Object.values(objects)) {
      if (!o.visible || hidden.has(o.layer)) continue;
      if (sel.has(o.id)) {
        selectedObjs.push(o);
        continue;
      }
      if (o.type === 'BUILDING') pushTo(buildings, chunkKey(o.position[0], o.position[2]), o);
      else if (o.type === 'ROAD') pushTo(roads, chunkKey(o.position[0], o.position[2]), o);
      else if (o.type === 'TREE') trees.push(o);
      else if (o.type === 'ZONE') zones.push(o);
      else singles.push(o);
    }
    // stable order so memoised chunks only rebuild when their members change
    for (const m of [buildings, roads]) for (const arr of m.values()) arr.sort((a, b) => (a.id < b.id ? -1 : 1));
    return { buildings, roads, trees, singles, zones, selectedObjs };
  }, [objects, selected, hidden]);

  return (
    <>
      {[...groups.buildings].map(([k, objs]) => (
        <BuildingChunk key={`b${k}`} objs={objs} heightAt={heightAt} shadows={shadows} />
      ))}
      {[...groups.roads].map(([k, objs]) => (
        <RoadChunk key={`r${k}`} objs={objs} heightAt={heightAt} />
      ))}
      <Trees objs={groups.trees} heightAt={heightAt} />
      {groups.zones.map((o) => (
        <Zone key={o.id} o={o} selected={false} heightAt={heightAt} />
      ))}
      {groups.singles.map((o) => (
        <IndividualObject key={o.id} o={o} heightAt={heightAt} selected={false} shadows={shadows} />
      ))}
      {groups.selectedObjs.map((o, i) =>
        i === 0 ? <Gizmo key={o.id} o={o} heightAt={heightAt} /> : o.type === 'ROAD' ? <SelectedRoad key={o.id} o={o} heightAt={heightAt} /> : o.type === 'ZONE' ? <Zone key={o.id} o={o} selected heightAt={heightAt} /> : <IndividualObject key={o.id} o={o} heightAt={heightAt} selected shadows={shadows} />,
      )}
    </>
  );
}

function pushTo<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

// ---------------------------------------------------------------- drawing & measuring overlays

function DrawOverlay({ heightAt }: { heightAt: HeightFn }) {
  const pts = useEditor((s) => s.drawPoints);
  const tool = useEditor((s) => s.tool);
  const measure = useEditor((s) => s.measure);
  const v = (p: { x: number; z: number }, lift = 0.3) => [p.x, heightAt(p.x, p.z) + lift, p.z] as [number, number, number];
  const closed = tool === 'zone' && pts.length >= 3 ? [...pts, pts[0]!] : pts;
  const mDist = measure.length === 2 ? Math.hypot(measure[1]!.x - measure[0]!.x, measure[1]!.z - measure[0]!.z) : null;
  return (
    <>
      {closed.length >= 2 && <Line points={closed.map((p) => v(p))} color={tool === 'zone' ? '#a78bfa' : '#fbbf24'} lineWidth={3} />}
      {pts.map((p, i) => (
        <mesh key={i} position={v(p, 0.4)}>
          <sphereGeometry args={[0.9, 10, 10]} />
          <meshBasicMaterial color={tool === 'zone' ? '#a78bfa' : '#fbbf24'} />
        </mesh>
      ))}
      {measure.length >= 1 && (
        <>
          {measure.map((p, i) => (
            <mesh key={i} position={v(p, 0.5)}>
              <sphereGeometry args={[0.7, 10, 10]} />
              <meshBasicMaterial color="#38bdf8" />
            </mesh>
          ))}
          {measure.length === 2 && (
            <>
              <Line points={measure.map((p) => v(p, 0.5))} color="#38bdf8" lineWidth={2} dashed dashSize={2} gapSize={1} />
              <Html position={v({ x: (measure[0]!.x + measure[1]!.x) / 2, z: (measure[0]!.z + measure[1]!.z) / 2 }, 3)} center>
                <div className="readout whitespace-nowrap rounded bg-ink-950/90 px-2 py-1 text-xs text-sky-300 ring-1 ring-sky-400/40">{mDist!.toFixed(1)} m</div>
              </Html>
            </>
          )}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- sensors

function Sensors({ envId, heightAt }: { envId: string; heightAt: HeightFn }) {
  const [sensors, setSensors] = useState<Sensor[]>([]);
  const show = useEditor((s) => s.view.sensors);
  useEffect(() => {
    let alive = true;
    get<{ sensors: Sensor[] }>(`/environments/${envId}/sensors`)
      .then((r) => alive && setSensors(r.sensors))
      .catch(() => undefined);
    const off = realtime?.subscribe(`env:${envId}:sensors`, (msg) => {
      if (msg.type !== 'sensor.reading') return;
      setSensors((cur) => {
        const by = new Map(msg.readings.map((r) => [r.sensorId, r]));
        return cur.map((s) => {
          const r = by.get(s.id);
          return r ? { ...s, lastValue: r.value, lastSeenAt: r.ts, status: r.status as Sensor['status'] } : s;
        });
      });
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [envId]);
  if (!show) return null;
  return (
    <>
      {sensors.map((s) => {
        const color = s.status === 'ONLINE' ? '#2ee6d6' : s.status === 'DEGRADED' ? '#fbbf24' : s.status === 'MAINTENANCE' ? '#94a3b8' : '#fb7185';
        const y = heightAt(s.position[0], s.position[2]) + s.position[1];
        return (
          <group key={s.id} position={[s.position[0], y, s.position[2]]}>
            <mesh position={[0, 2.5, 0]}>
              <octahedronGeometry args={[0.9]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.6} />
            </mesh>
            <mesh position={[0, 1.2, 0]}>
              <cylinderGeometry args={[0.06, 0.06, 2.4, 4]} />
              <meshBasicMaterial color={color} />
            </mesh>
            <Html position={[0, 4.6, 0]} center distanceFactor={120} zIndexRange={[10, 0]}>
              <div className="pointer-events-none whitespace-nowrap rounded bg-ink-950/85 px-1.5 py-0.5 text-[10px] text-fog-100 ring-1 ring-white/10">
                <span className="readout" style={{ color }}>
                  {s.lastValue == null ? '—' : s.lastValue.toFixed(1)} {s.unit}
                </span>{' '}
                <span className="text-fog-400">{s.name}</span>
              </div>
            </Html>
          </group>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- simulation overlay

const vehicleGeom = new THREE.BoxGeometry(1.9, 1.5, 4.4).translate(0, 0.75, 0);
const pedGeom = new THREE.CapsuleGeometry(0.25, 1.1, 2, 6).translate(0, 0.8, 0);
const MAX_AGENTS = 5000;

function SimOverlay({ heightAt }: { heightAt: HeightFn }) {
  const frame = useSimView((s) => s.frame);
  const overlays = useSimView((s) => s.overlays);
  const veh = useRef<THREE.InstancedMesh>(null);
  const peds = useRef<THREE.InstancedMesh>(null);
  const objects = useEditor((s) => s.objects);

  useEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const fill = (mesh: THREE.InstancedMesh | null, arr: number[] | undefined, on: boolean) => {
      if (!mesh) return;
      const n = on && arr ? Math.min(MAX_AGENTS, Math.floor(arr.length / 3)) : 0;
      for (let i = 0; i < n; i++) {
        const x = arr![i * 3]!;
        const z = arr![i * 3 + 1]!;
        const h = arr![i * 3 + 2]!;
        // sim heading h means direction (sin h, cos h) in XZ; the box is modelled along +Z
        q.setFromAxisAngle(up, h);
        m.compose(p.set(x, heightAt(x, z), z), q, one);
        mesh.setMatrixAt(i, m);
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    };
    fill(veh.current, frame?.vehicles, overlays.vehicles);
    fill(peds.current, frame?.pedestrians, overlays.pedestrians);
  }, [frame, overlays, heightAt]);

  return (
    <>
      <instancedMesh ref={veh} args={[vehicleGeom, undefined, MAX_AGENTS]} frustumCulled={false} castShadow>
        <meshStandardMaterial color="#f8b84e" emissive="#7a4b00" emissiveIntensity={0.3} />
      </instancedMesh>
      <instancedMesh ref={peds} args={[pedGeom, undefined, MAX_AGENTS]} frustumCulled={false}>
        <meshStandardMaterial color="#c4b5fd" emissive="#4c1d95" emissiveIntensity={0.4} />
      </instancedMesh>
      {frame?.movers.map((mv) => {
        const o = objects[mv.id];
        return (
          <mesh key={mv.id} position={[mv.x, heightAt(mv.x, mv.z) + 1, mv.z]}>
            <boxGeometry args={[2, 2, 4]} />
            <meshStandardMaterial color={o?.color ?? '#f59e0b'} emissive="#f59e0b" emissiveIntensity={0.5} />
          </mesh>
        );
      })}
      {overlays.density && frame?.density && <GridOverlay grid={frame.density} max={2} palette="density" y={0.25} />}
      {overlays.pollution && frame?.pollution && <GridOverlay grid={frame.pollution} max={75} palette="pollution" y={0.35} />}
    </>
  );
}

function GridOverlay({ grid, max, palette, y }: { grid: NonNullable<import('@dt/shared').SimFrameDTO['density']>; max: number; palette: 'density' | 'pollution'; y: number }) {
  const tex = useMemo(() => {
    const data = new Uint8Array(grid.cols * grid.rows * 4);
    const c = new THREE.Color();
    for (let r = 0; r < grid.rows; r++)
      for (let col = 0; col < grid.cols; col++) {
        const v = grid.values[r * grid.cols + col] ?? 0;
        const t = Math.min(1, Math.max(0, v / max));
        const i = (r * grid.cols + col) * 4;
        if (palette === 'density') c.setHSL(0.5 - t * 0.5, 0.9, 0.5);
        else c.setHSL(0.33 - t * 0.33, 0.85, 0.5);
        data[i] = c.r * 255;
        data[i + 1] = c.g * 255;
        data[i + 2] = c.b * 255;
        data[i + 3] = v <= (palette === 'density' ? 0.01 : 9) ? 0 : Math.round(60 + t * 150);
      }
    const t = new THREE.DataTexture(data, grid.cols, grid.rows, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }, [grid, max, palette]);
  useEffect(() => () => tex.dispose(), [tex]);
  const w = grid.cols * grid.cellSize;
  const h = grid.rows * grid.cellSize;
  return (
    // row 0 at originZ; texture v=0 is the bottom, so flip with rotation so rows map to +z
    <mesh position={[grid.originX + w / 2, y, grid.originZ + h / 2]} rotation={[Math.PI / 2, 0, 0]} renderOrder={5}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

// ---------------------------------------------------------------- lighting, chunks, camera

function Lighting({ lat }: { lat: number }) {
  const env = useEditor((s) => s.environment);
  const shadows = useEditor((s) => s.view.shadows);
  const hour = env?.lighting.timeOfDay ?? 12;
  const day = env?.lighting.dayOfYear ?? 172;
  const sun = solarPosition(lat, day, hour);
  const dir = sunDirection(sun);
  const elev = Math.max(0, sun.elevation);
  const intensity = elev > 0 ? 0.4 + Math.min(1, elev / 40) * 2.2 : 0;
  const { scene } = useThree();
  useEffect(() => {
    const night = elev <= 0;
    const bg = new THREE.Color(night ? '#060a10' : elev < 8 ? '#2b2433' : '#0d1620');
    scene.background = bg;
    const fd = env?.lighting.fogDensity ?? 0;
    scene.fog = fd > 0 ? new THREE.FogExp2(bg, fd) : null;
  }, [scene, elev, env?.lighting.fogDensity]);
  const light = useRef<THREE.DirectionalLight>(null);
  const { controls } = useThree() as unknown as { controls: { target: THREE.Vector3 } | null };
  useFrame(() => {
    // keep the shadow frustum centred on the area being looked at
    const t = controls?.target;
    if (!light.current || !t) return;
    light.current.position.set(t.x + dir[0] * 600, Math.max(30, dir[1] * 600), t.z + dir[2] * 600);
    light.current.target.position.copy(t);
    light.current.target.updateMatrixWorld();
  });
  return (
    <>
      <hemisphereLight args={['#bcd4e6', '#1b2228', elev > 0 ? 0.55 : 0.15]} />
      <ambientLight intensity={elev > 0 ? 0.15 : 0.08} />
      <directionalLight
        ref={light}
        intensity={intensity}
        color={elev < 10 ? '#ffc68a' : '#fff6e8'}
        castShadow={shadows && elev > 0}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-350}
        shadow-camera-right={350}
        shadow-camera-top={350}
        shadow-camera-bottom={-350}
        shadow-camera-far={2000}
        shadow-bias={-0.0004}
      />
    </>
  );
}

/** Streams objects in by 400 m chunk around the orbit target when the scene is large. */
function ChunkLoader({ envId }: { envId: string }) {
  const chunkMode = useEditor((s) => s.chunkMode);
  const { controls } = useThree() as unknown as { controls: { target: THREE.Vector3 } | null };
  const loading = useRef(new Set<string>());
  const last = useRef(0);
  useFrame(({ clock }) => {
    if (!chunkMode || !controls) return;
    if (clock.elapsedTime - last.current < 0.75) return;
    last.current = clock.elapsedTime;
    const s = useEditor.getState();
    // keep a wider ring than we load so small camera moves don't thrash
    s.evictChunks(new Set(chunksAround(controls.target.x, controls.target.z, 1600)));
    for (const key of chunksAround(controls.target.x, controls.target.z, 800)) {
      if (s.loadedChunks.has(key) || loading.current.has(key)) continue;
      loading.current.add(key);
      const [cx, cz] = key.split(',').map(Number) as [number, number];
      const q = `minX=${cx * CHUNK_SIZE}&maxX=${(cx + 1) * CHUNK_SIZE}&minZ=${cz * CHUNK_SIZE}&maxZ=${(cz + 1) * CHUNK_SIZE}&limit=5000`;
      void loadAll(`/environments/${envId}/objects?${q}`)
        .then((objs) => useEditor.getState().ingest(objs, key))
        .finally(() => loading.current.delete(key));
    }
  });
  return null;
}

export async function loadAll(base: string): Promise<SceneObject[]> {
  const out: SceneObject[] = [];
  let cursor: string | null = null;
  do {
    const sep = base.includes('?') ? '&' : '?';
    const res: { objects: SceneObject[]; nextCursor: string | null } = await get(`${base}${cursor ? `${sep}cursor=${cursor}` : ''}`);
    out.push(...res.objects);
    cursor = res.nextCursor;
  } while (cursor);
  return out;
}

/** Exposes camera focus to the toolbar/keyboard via a window event. */
function CameraRig({ heightAt }: { heightAt: HeightFn }) {
  const { camera, controls } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; update(): void } | null };
  useEffect(() => {
    const onFocus = (e: Event) => {
      const d = (e as CustomEvent<{ x: number; z: number; r: number }>).detail;
      if (!controls) return;
      const y = heightAt(d.x, d.z);
      const offset = camera.position.clone().sub(controls.target).normalize().multiplyScalar(Math.max(40, d.r * 2.5));
      controls.target.set(d.x, y, d.z);
      camera.position.copy(controls.target).add(offset);
      controls.update();
    };
    window.addEventListener('dt:focus', onFocus);
    return () => window.removeEventListener('dt:focus', onFocus);
  }, [camera, controls, heightAt]);
  return null;
}


// ---------------------------------------------------------------- root

export default function Viewport({ envId, lat, children }: { envId: string; lat: number; children?: ReactNode }) {
  const [terrain, setTerrain] = useState<TerrainData | null>(null);
  const terrainCfg = useEditor((s) => s.environment?.terrain);
  const view = useEditor((s) => s.view);
  const tool = useEditor((s) => s.tool);

  useEffect(() => {
    let alive = true;
    get<TerrainData>(`/environments/${envId}/terrain?res=129`)
      .then((t) => alive && setTerrain(t))
      .catch(() => alive && setTerrain(null));
    return () => {
      alive = false;
    };
  }, [envId, terrainCfg?.mode, terrainCfg?.amplitude, terrainCfg?.seed, terrainCfg?.size, terrainCfg?.gridLayerId, terrainCfg?.color]);

  const heightAt = useMemo(() => createTerrainSampler(terrain), [terrain]);

  const onGround = (p: THREE.Vector3, e: ThreeEvent<MouseEvent>) => {
    const s = useEditor.getState();
    const pt = { x: round(p.x), z: round(p.z) };
    if (s.tool === 'place' && s.template && s.canEdit) {
      if (s.lockedLayers.has(s.activeLayer)) return;
      s.add(s.template, [pt.x, 0, pt.z]);
      if (!e.shiftKey) s.setTool('translate');
    } else if ((s.tool === 'road' || s.tool === 'zone') && s.canEdit) s.addDrawPoint(pt);
    else if (s.tool === 'measure') s.addMeasurePoint(pt);
    else s.select(null);
  };

  const cursor = tool === 'place' || tool === 'road' || tool === 'zone' || tool === 'measure' ? 'crosshair' : 'default';
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ position: [180, 160, 220], fov: 50, near: 0.5, far: 12000 }}
      style={{ cursor }}
      onPointerMissed={() => useEditor.getState().tool === 'select' && useEditor.getState().select(null)}
      data-testid="viewport"
    >
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI / 2.05} minDistance={5} maxDistance={6000} />
      <Lighting lat={lat} />
      <Terrain data={terrain} onGround={onGround} />
      {view.grid && (
        <Grid
          position={[0, 0.02, 0]}
          args={[terrain?.size ?? 2000, terrain?.size ?? 2000]}
          cellSize={10}
          sectionSize={100}
          cellColor="#24414a"
          sectionColor="#2e6a72"
          fadeDistance={1800}
          fadeStrength={1.5}
          infiniteGrid={false}
        />
      )}
      <SceneContent heightAt={heightAt} />
      <DrawOverlay heightAt={heightAt} />
      <Sensors envId={envId} heightAt={heightAt} />
      <SimOverlay heightAt={heightAt} />
      <ChunkLoader envId={envId} />
      <CameraRig heightAt={heightAt} />
      {children}
    </Canvas>
  );
}
