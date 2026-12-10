'use client';
/** Landing-page hero: a procedurally generated district rendered with instancing. */
import { Canvas, useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

const GRID = 14;
const BLOCK = 10;

function rand(i: number) {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function Buildings() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const { matrices, colors, count } = useMemo(() => {
    const m: THREE.Matrix4[] = [];
    const c: THREE.Color[] = [];
    const o = new THREE.Object3D();
    let k = 0;
    for (let i = 0; i < GRID; i++)
      for (let j = 0; j < GRID; j++) {
        for (let q = 0; q < 4; q++) {
          const id = i * 1000 + j * 10 + q;
          const cx = (i - GRID / 2) * BLOCK + (q % 2 ? 2.2 : -2.2);
          const cz = (j - GRID / 2) * BLOCK + (q > 1 ? 2.2 : -2.2);
          const dist = Math.hypot(cx, cz) / (GRID * BLOCK * 0.5);
          const h = 1 + rand(id) * 10 * Math.max(0.15, 1.2 - dist) ** 2 + (rand(id + 7) > 0.97 ? 12 : 0);
          o.position.set(cx, h / 2, cz);
          o.scale.set(3.2, h, 3.2);
          o.updateMatrix();
          m.push(o.matrix.clone());
          c.push(new THREE.Color().setHSL(0.52 + rand(id + 3) * 0.06, 0.35, 0.12 + rand(id + 5) * 0.1));
          k++;
        }
      }
    return { matrices: m, colors: c, count: k };
  }, []);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    matrices.forEach((mat, i) => {
      mesh.setMatrixAt(i, mat);
      mesh.setColorAt(i, colors[i]!);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [matrices, colors]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]}>
      <boxGeometry />
      <meshStandardMaterial roughness={0.6} metalness={0.2} />
    </instancedMesh>
  );
}

function Traffic() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const N = 160;
  const agents = useMemo(
    () =>
      Array.from({ length: N }, (_, i) => ({
        lane: Math.floor(rand(i) * (GRID + 1)),
        axis: rand(i + 1) > 0.5 ? 0 : 1,
        t: rand(i + 2),
        speed: (0.02 + rand(i + 3) * 0.03) * (rand(i + 4) > 0.5 ? 1 : -1),
      })),
    [],
  );
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame((_, dt) => {
    if (!ref.current) return;
    const span = GRID * BLOCK;
    agents.forEach((a, i) => {
      a.t = (a.t + a.speed * dt + 1) % 1;
      const along = a.t * span - span / 2;
      const across = (a.lane - GRID / 2) * BLOCK - BLOCK / 2;
      if (a.axis === 0) o.position.set(along, 0.3, across);
      else o.position.set(across, 0.3, along);
      o.scale.setScalar(0.5);
      o.updateMatrix();
      ref.current!.setMatrixAt(i, o.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, N]}>
      <sphereGeometry args={[0.5, 8, 8]} />
      <meshBasicMaterial color="#2ee6d6" toneMapped={false} />
    </instancedMesh>
  );
}

function Rig() {
  useFrame(({ camera, clock }) => {
    const t = clock.elapsedTime * 0.05;
    camera.position.set(Math.cos(t) * 110, 60, Math.sin(t) * 110);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

export default function HeroScene() {
  return (
    <Canvas dpr={[1, 1.5]} camera={{ fov: 35, near: 1, far: 600, position: [110, 60, 0] }} gl={{ antialias: true }}>
      <color attach="background" args={['#05080e']} />
      <fog attach="fog" args={['#05080e', 90, 260]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[60, 80, 30]} intensity={1.3} color="#cfe8ff" />
      <pointLight position={[0, 30, 0]} intensity={600} color="#2ee6d6" distance={140} />
      <gridHelper args={[GRID * BLOCK + 40, (GRID * BLOCK + 40) / 5, '#123', '#0c1826']} />
      <Buildings />
      <Traffic />
      <Rig />
    </Canvas>
  );
}
