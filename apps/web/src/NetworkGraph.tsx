import { useEffect, useRef, useState } from "react";

interface GraphNode {
  id: string;
  x: number;
  y: number;
  risk: "critical" | "high" | "normal";
}

const nodes: GraphNode[] = [
  { id: "4821", x: 0.1, y: 0.25, risk: "normal" },
  { id: "9017", x: 0.25, y: 0.72, risk: "high" },
  { id: "7305", x: 0.32, y: 0.23, risk: "normal" },
  { id: "5129", x: 0.48, y: 0.51, risk: "critical" },
  { id: "8214", x: 0.58, y: 0.16, risk: "normal" },
  { id: "3648", x: 0.69, y: 0.39, risk: "high" },
  { id: "1183", x: 0.84, y: 0.23, risk: "normal" },
  { id: "2056", x: 0.9, y: 0.68, risk: "normal" },
  { id: "7742", x: 0.68, y: 0.81, risk: "normal" },
  { id: "6093", x: 0.41, y: 0.91, risk: "normal" },
  { id: "3361", x: 0.13, y: 0.9, risk: "normal" },
];

const links: [number, number][] = [
  [0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [2, 4], [3, 4], [3, 5],
  [3, 8], [3, 9], [4, 5], [4, 6], [5, 6], [5, 7], [5, 8], [7, 8],
  [8, 9], [9, 10], [1, 10],
];

const riskColors: Record<GraphNode["risk"], [number, number, number]> = {
  critical: [1, 0.43, 0.4],
  high: [0.94, 0.7, 0.36],
  normal: [0.34, 0.88, 0.74],
};

const vertexShader = `
  attribute vec2 a_position;
  attribute vec4 a_color;
  attribute float a_size;
  varying vec4 v_color;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    gl_PointSize = a_size;
    v_color = a_color;
  }
`;

const fragmentShader = `
  precision mediump float;
  varying vec4 v_color;
  uniform float u_round;
  void main() {
    if (u_round > 0.5) {
      float distanceFromCenter = length(gl_PointCoord - vec2(0.5));
      float alpha = 1.0 - smoothstep(0.28, 0.5, distanceFromCenter);
      if (alpha < 0.02) discard;
      gl_FragColor = vec4(v_color.rgb, v_color.a * alpha);
    } else {
      gl_FragColor = v_color;
    }
  }
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Unable to create a WebGL shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "Unknown shader compilation error.";
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexShader);
  let fragment: WebGLShader;
  try {
    fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShader);
  } catch (error) {
    gl.deleteShader(vertex);
    throw error;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    throw new Error("Unable to create a WebGL program.");
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || "Unknown WebGL program linking error.";
    gl.deleteProgram(program);
    throw new Error(message);
  }
  return program;
}

function toClipSpace(value: number, invert = false): number {
  const coordinate = value * 2 - 1;
  return invert ? -coordinate : coordinate;
}

export default function NetworkGraph() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [renderError, setRenderError] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    if (!gl) {
      setRenderError("WebGL is unavailable in this browser.");
      return;
    }

    let program: WebGLProgram;
    try {
      program = createProgram(gl);
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "The network visualization could not start.");
      return;
    }

    const positionLocation = gl.getAttribLocation(program, "a_position");
    const colorLocation = gl.getAttribLocation(program, "a_color");
    const sizeLocation = gl.getAttribLocation(program, "a_size");
    const roundLocation = gl.getUniformLocation(program, "u_round");
    const buffer = gl.createBuffer();
    if (!buffer || positionLocation < 0 || colorLocation < 0 || sizeLocation < 0 || !roundLocation) {
      gl.deleteProgram(program);
      setRenderError("WebGL could not initialize the network renderer.");
      return;
    }

    const edgeVertices = new Float32Array(links.flatMap(([from, to]) => {
      const start = nodes[from];
      const end = nodes[to];
      return [
        toClipSpace(start.x), toClipSpace(start.y, true),
        toClipSpace(end.x), toClipSpace(end.y, true),
      ];
    }));
    const pointBuffer = new Float32Array(nodes.length * 14);
    let animationFrame = 0;
    let disposed = false;

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(bounds.width * pixelRatio));
      const height = Math.max(1, Math.round(bounds.height * pixelRatio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const draw = (time: number) => {
      if (disposed) return;
      resize();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

      gl.bufferData(gl.ARRAY_BUFFER, edgeVertices, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
      gl.disableVertexAttribArray(colorLocation);
      gl.vertexAttrib4f(colorLocation, 0.25, 0.38, 0.46, 0.55);
      gl.disableVertexAttribArray(sizeLocation);
      gl.vertexAttrib1f(sizeLocation, 1);
      gl.uniform1f(roundLocation, 0);
      gl.drawArrays(gl.LINES, 0, edgeVertices.length / 2);

      nodes.forEach((node, index) => {
        const [red, green, blue] = riskColors[node.risk];
        const pulse = node.risk === "critical" ? 0.82 + Math.sin(time / 420) * 0.18 : 1;
        const offset = index * 14;
        pointBuffer.set([
          toClipSpace(node.x), toClipSpace(node.y, true),
          red, green, blue, node.risk === "critical" ? 0.2 : 0.12, (node.risk === "critical" ? 30 : 22) * pulse,
        ], offset);
        pointBuffer.set([
          toClipSpace(node.x), toClipSpace(node.y, true),
          red, green, blue, 1, (node.risk === "critical" ? 11 : node.risk === "high" ? 8 : 6) * pulse,
        ], offset + 7);
      });

      gl.bufferData(gl.ARRAY_BUFFER, pointBuffer, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(colorLocation);
      gl.vertexAttribPointer(colorLocation, 4, gl.FLOAT, false, 28, 8);
      gl.enableVertexAttribArray(sizeLocation);
      gl.vertexAttribPointer(sizeLocation, 1, gl.FLOAT, false, 28, 24);
      gl.uniform1f(roundLocation, 1);
      gl.drawArrays(gl.POINTS, 0, nodes.length * 2);

      animationFrame = window.requestAnimationFrame(draw);
    };

    animationFrame = window.requestAnimationFrame(draw);
    const handleVisibility = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(animationFrame);
      } else {
        animationFrame = window.requestAnimationFrame(draw);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.cancelAnimationFrame(animationFrame);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <div className="network-visual">
      <canvas
        aria-label="WebGL visualization of synthetic account relationships and risk signals"
        className="network-canvas"
        ref={canvasRef}
        role="img"
      />
      {nodes.filter((node) => node.risk !== "normal").map((node) => (
        <span
          aria-hidden="true"
          className={`network-node-label ${node.risk}`}
          key={node.id}
          style={{ left: `${node.x * 100}%`, top: `${node.y * 100}%` }}
        >
          •• {node.id}
        </span>
      ))}
      {renderError && <p className="webgl-error" role="status">{renderError}</p>}
      <div className="network-legend" aria-label="Network graph legend">
        <span><i className="legend-dot mint" /> Monitored</span>
        <span><i className="legend-dot amber" /> Elevated</span>
        <span><i className="legend-dot critical-dot" /> Priority review</span>
      </div>
      <span className="network-node-count">11 ACCOUNTS · 19 CONNECTIONS</span>
    </div>
  );
}
