import {
  useCallback,
  useEffect,
  useState,
  useMemo,
  useContext,
  useRef,
} from "react";
import { AppContext } from "../contexts/AppContext";
import type { CompiledSchema } from "@hyperjump/json-schema/experimental";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import { toPng } from "html-to-image";
import {
  ReactFlow,
  Background,
  Controls,
  useNodesState,
  useEdgesState,
  Position,
  BackgroundVariant,
  useReactFlow,
  getNodesBounds,
  getViewportForBounds,
  type NodeMouseHandler,
  type OnNodeDrag,
} from "@xyflow/react";

import CustomNode from "./CustomReactFlowNode";
import NodeDetailsPopup from "./NodeDetailsPopup";

import {
  processAST,
  type GraphEdge,
  type GraphNode,
  type NodeData,
} from "../utils/processAST";
import { sortAST } from "../utils/sortAST";
import { resolveCollisions } from "../utils/resolveCollisions";
import { MdNavigateBefore, MdNavigateNext } from "react-icons/md";
import { CgClose } from "react-icons/cg";
import { extractKeywords } from "../utils/searchNodeHelpers";

const nodeTypes = { customNode: CustomNode };

const NODE_WIDTH = 172;
const NODE_HEIGHT = 36;
const HORIZONTAL_GAP = 150;

const GraphView = ({
  compiledSchema,
}: {
  compiledSchema: CompiledSchema | null;
}) => {
  const { setCenter, getZoom, fitView, getNodes } = useReactFlow();
  const { theme, selectedNode, setSelectedNode, searchString, registerNavigateMatch, registerExportGraph } =
    useContext(AppContext);
  const containerRef = useRef<HTMLDivElement>(null);

  const [nodes, setNodes, onNodeChange] = useNodesState<GraphNode>([]);
  const [edges, setEdges, onEdgeChange] = useEdgesState<GraphEdge>([]);
  const collisionResolvedRef = useRef(false);
  const [isGraphReady, setIsGraphReady] = useState(false);
  const [minHoldDone, setMinHoldDone] = useState(false);
  const [loaderDismissed, setLoaderDismissed] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [matchedNodes, setMatchedNodes] = useState<GraphNode[]>([]);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [showErrorPopup, setShowErrorPopup] = useState(true);
  const [openNodeDetailsPopup, setOpenNodeDetailsPopup] = useState(false);
  const matchCount = matchedNodes.length;

  const navigateMatch = useCallback(
    (direction: "next" | "prev") => {
      if (!matchCount) return;

      setCurrentMatchIndex((prevIndex) => {
        const newIndex =
          direction === "next"
            ? (prevIndex + 1) % matchCount
            : (prevIndex - 1 + matchCount) % matchCount;

        const foundNode = matchedNodes[newIndex];

        const x = foundNode.position.x + NODE_WIDTH / 2;
        const y = foundNode.position.y + NODE_HEIGHT / 2;

        setSelectedNode({
          id: foundNode.id,
          data: foundNode.data,
        });
        setCenter(x, y, { zoom: Math.max(getZoom(), 1), duration: 500 });

        setNodes((nds) =>
          nds.map((n) => ({
            ...n,
            selected: n.id === foundNode.id,
          }))
        );

        return newIndex;
      });
    },
    [matchedNodes, matchCount, setCenter, getZoom, setNodes]
  );

  useEffect(() => {
    registerNavigateMatch(navigateMatch);
  }, [navigateMatch, registerNavigateMatch]);

  const onNodeClick: NodeMouseHandler = useCallback((_event, node) => {
    if (selectedNode?.id === node.id) {
      setOpenNodeDetailsPopup(true);
    } else {
      setSelectedNode({
        id: node.id,
        data: node.data,
      });
      setOpenNodeDetailsPopup(false);
    }
    // Select connected edges programmatically to allow native selection handling
    setEdges((eds) =>
      eds.map((edge) => {
        const isConnected = edge.source === node.id || edge.target === node.id;
        return {
          ...edge,
          selected: isConnected,
        };
      })
    );
  }, [selectedNode, setSelectedNode, setEdges]);

  // Keep the currently selected node and its connected edges highlighted when
  // a node is dragged, preventing React Flow's drag handler from clearing or
  // desyncing selection state from AppContext (which drives the editor highlight).
  const onNodeDragStart: OnNodeDrag<GraphNode> = useCallback(() => {
    if (!selectedNode) return;
    setNodes((nds) => {
      let changed = false;
      const next = nds.map((n) => {
        const shouldSelect = n.id === selectedNode.id;
        if (!!n.selected !== shouldSelect) {
          changed = true;
          return { ...n, selected: shouldSelect };
        }
        return n;
      });
      return changed ? next : nds;
    });
    setEdges((eds) => {
      let changed = false;
      const next = eds.map((edge) => {
        const isConnected =
          edge.source === selectedNode.id || edge.target === selectedNode.id;
        if (isConnected && !edge.selected) {
          changed = true;
          return { ...edge, selected: true };
        }
        return edge;
      });
      return changed ? next : eds;
    });
  }, [selectedNode, setNodes, setEdges]);

  const clearSelection = useCallback(() => {
    setSelectedNode(null);
    setOpenNodeDetailsPopup(false);
    setHoveredEdgeId(null);
    setNodes((nds) => {
      let changed = false;
      const next = nds.map((n) => {
        if (n.selected) {
          changed = true;
          return { ...n, selected: false };
        }
        return n;
      });
      return changed ? next : nds;
    });
    setEdges((eds) => {
      let changed = false;
      const next = eds.map((edge) => {
        if (edge.selected) {
          changed = true;
          return { ...edge, selected: false };
        }
        return edge;
      });
      return changed ? next : eds;
    });
  }, [setSelectedNode, setNodes, setEdges]);

  const selectNodeById = useCallback(
    (nodeId: string) => {
      const targetNode = nodes.find((n) => n.id === nodeId);
      if (!targetNode) return;

      setSelectedNode({ id: targetNode.id, data: targetNode.data });
      setOpenNodeDetailsPopup(true);

      const x = targetNode.position.x + NODE_WIDTH / 2;
      const y = targetNode.position.y + NODE_HEIGHT / 2;
      setCenter(x, y, { zoom: Math.max(getZoom(), 1), duration: 500 });

      setNodes((nds) =>
        nds.map((n) => ({ ...n, selected: n.id === nodeId }))
      );
      setEdges((eds) =>
        eds.map((edge) => ({
          ...edge,
          selected: edge.source === nodeId || edge.target === nodeId,
        }))
      );
    },
    [nodes, setSelectedNode, setCenter, getZoom, setNodes, setEdges]
  );

  const selectParent = useCallback(
    (currentNodeId: string) => {
      const parentEdge = edges.find((e) => e.target === currentNodeId);
      if (parentEdge) selectNodeById(parentEdge.source);
    },
    [edges, selectNodeById]
  );

  const selectChild = useCallback(
    (currentNodeId: string, childIndex = 0) => {
      const childEdges = edges.filter((e) => e.source === currentNodeId);
      if (childEdges[childIndex]) selectNodeById(childEdges[childIndex].target);
    },
    [edges, selectNodeById]
  );

  // relations of the currently selected node, used to decide
  // which navigation buttons the details popup should render
  const { hasParent, childEdges } = useMemo(() => {
    const id = selectedNode?.id;
    if (!id) return { hasParent: false, childEdges: [] as GraphEdge[] };

    const parentEdge = edges.find(
      (e) => e.target === id && !e.targetHandle?.includes("$ref")
    );

    return {
      // the root's incoming edge points to a phantom "root" source, so
      // only report a parent when its node actually exists in the graph
      hasParent:
        !!parentEdge && nodes.some((n) => n.id === parentEdge.source),
      childEdges: edges.filter((e) => e.source === id),
    };
  }, [edges, nodes, selectedNode]);

  const generateNodesAndEdges = useCallback(
    (
      compiledSchema: CompiledSchema | null,
      nodes: GraphNode[] = [],
      edges: GraphEdge[] = []
    ) => {
      if (!compiledSchema) return;
      const { ast, schemaUri } = compiledSchema;
      // console.log(ast)
      processAST({
        ast: sortAST(ast),
        schemaUri,
        nodes,
        edges,
        parentId: null,
        childId: null,
        nodeTitle: "root",
      });

      return { nodes, edges };
    },
    []
  );

  const getLayoutedElements = useCallback(
    (nodes: GraphNode[], edges: GraphEdge[], direction = "LR") => {
      // Create a fresh Dagre graph instance for this layout calculation
      // Prevents stale nodes from previous schemas corrupting the layout
      const dagreGraph = new dagre.graphlib.Graph().setDefaultEdgeLabel(
        () => ({})
      );

      const isHorizontal = direction === "LR";
      dagreGraph.setGraph({ rankdir: direction });

      nodes.forEach((node) => {
        dagreGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
      });
      edges.forEach((edge) => {
        dagreGraph.setEdge(edge.source, edge.target);
      });
      dagre.layout(dagreGraph);

      const newNodes = nodes.map((node) => {
        const nodeWithPosition = dagreGraph.node(node.id);
        const newNode: GraphNode = {
          ...node,
          targetPosition: isHorizontal ? Position.Left : Position.Top,
          sourcePosition: isHorizontal ? Position.Right : Position.Bottom,
          // We are shifting the dagre node position (anchor=center center) to the top left
          // so it matches the React Flow node anchor point (top left).
          position: {
            x:
              nodeWithPosition.x -
              NODE_WIDTH / 2 +
              (NODE_WIDTH + HORIZONTAL_GAP) * node.depth,
            y: nodeWithPosition.y - NODE_HEIGHT / 2,
          },
        };

        return newNode;
      });

      return { nodes: newNodes, edges };
    },
    []
  );

  // TODO: check if the following approach to bringing the selected edge to the top has any significant performance issues
  // check if logic can be optimised
  const orderedEdges = useMemo(() => {
    const normal: typeof edges = [];
    const selected: typeof edges = [];

    for (const edge of edges) {
      if (edge.selected) selected.push(edge);
      else normal.push(edge);
    }

    return [...normal, ...selected];
  }, [edges]);

  const animatedEdges = useMemo(
    () =>
      orderedEdges.map((edge) => {
        const isHovered = edge.id === hoveredEdgeId;
        const isSelected = edge.selected;
        const isActive = isHovered || isSelected;
        const strokeColor = isActive ? edge.data.color : "var(--color-edge)";
        const strokeWidth = isActive ? 2.5 : 1;
        return {
          ...edge,
          animated: isActive,
          style: {
            ...edge.style,
            stroke: strokeColor,
            strokeWidth: strokeWidth,
          },
        };
      }),
    [orderedEdges, hoveredEdgeId]
  );

  useEffect(() => {
    try {
      const result = generateNodesAndEdges(compiledSchema);
      if (!result) return;

      const { nodes: rawNodes, edges: rawEdges } = result;
      const { nodes: layoutedNodes, edges: layoutedEdges } =
        getLayoutedElements(rawNodes, rawEdges);

      setNodes(layoutedNodes);
      setEdges(layoutedEdges);

      // important: reset collision flag when schema changes
      collisionResolvedRef.current = false;
    } catch (err) {
      console.error("Error generating visualization graph: ", err);
    }
  }, [
    compiledSchema,
    generateNodesAndEdges,
    getLayoutedElements,
    setEdges,
    setNodes,
  ]);

  const allNodesMeasured = useCallback((nodes: GraphNode[]) => {
    return (
      nodes.length > 0 &&
      nodes.every((n) => n.measured?.width && n.measured?.height)
    );
  }, []);

  useEffect(() => {
    if (collisionResolvedRef.current) return;
    if (!allNodesMeasured(nodes)) return;
    const resolved = resolveCollisions(nodes, {
      maxIterations: 500,
      overlapThreshold: 0.5,
      margin: 20,
    });
    setNodes(resolved);
    collisionResolvedRef.current = true;

    setTimeout(() => {
      fitView({ duration: isGraphReady ? 800 : 0, padding: 0.05 });
      setIsGraphReady(true);
    }, 300);
  }, [nodes, allNodesMeasured, setNodes, fitView]);

  useEffect(() => {
    const timer = setTimeout(() => setMinHoldDone(true), 1800);
    return () => clearTimeout(timer);
  }, []);

  const graphVisible = isGraphReady && minHoldDone;
  const showLoader = !graphVisible || !loaderDismissed;

  useEffect(() => {
    if (!graphVisible) return;
    const timer = setTimeout(() => setLoaderDismissed(true), 450);
    return () => clearTimeout(timer);
  }, [graphVisible]);

  useEffect(() => {
    if (!errorMessage) return;
    const timer = setTimeout(() => {
      setShowErrorPopup(false);
    }, 3000);
    return () => clearTimeout(timer);
  }, [errorMessage]);

  useEffect(() => {
    if (!containerRef.current) return;

    let timeoutId: ReturnType<typeof setTimeout>;
    let initialized = false;

    const observer = new ResizeObserver(() => {
      if (!initialized) {
        initialized = true;
        return;
      }
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        const currentZoom = getZoom();
        fitView({
          duration: 800,
          minZoom: currentZoom,
          maxZoom: currentZoom,
          padding: 0.05,
        });
      }, 100);
    });

    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      clearTimeout(timeoutId);
    };
  }, []);

  useEffect(() => {
    const trimmed = searchString.trim();

    const timeout = setTimeout(() => {
      if (!trimmed || trimmed.length < 3) {
        setMatchedNodes([]);
        setCurrentMatchIndex(0);
        setErrorMessage("");
        setShowErrorPopup(false);
        clearSelection();
        fitView({ duration: 800, padding: 0.05 });
        return;
      }

      const searchWords = trimmed.toLowerCase().match(/[a-zA-Z0-9_]+/g) || [];

      const foundNodes =
        searchWords.length === 0
          ? []
          : nodes.filter((node) => {
              const titleKeyWords = extractKeywords(node.data.nodeLabel);
              return searchWords.every((word) => titleKeyWords.includes(word));
            });

      setMatchedNodes(foundNodes);

      if (foundNodes.length > 0) {
        setCurrentMatchIndex(0);
        const firstNode = foundNodes[0];
        const x = firstNode.position.x + NODE_WIDTH / 2;
        const y = firstNode.position.y + NODE_HEIGHT / 2;

        setSelectedNode({
          id: firstNode.id,
          data: firstNode.data,
        });

        setCenter(x, y, { zoom: Math.max(getZoom(), 1), duration: 500 });
        setNodes((nds) => {
          let changed = false;
          const newNodes = nds.map((n) => {
            const selected = n.id === firstNode.id;
            if (n.selected !== selected) changed = true;
            return { ...n, selected };
          });
          return changed ? newNodes : nds;
        });

        setErrorMessage("");
        setShowErrorPopup(false);
      } else {
        clearSelection();
        fitView({ duration: 800, padding: 0.05 });
        setErrorMessage(`${trimmed} is not in schema`);
        setShowErrorPopup(true);
      }
    }, 300);

    return () => clearTimeout(timeout);
  }, [searchString]);

  const onDownload = useCallback(() => {
    const nodesBounds = getNodesBounds(getNodes());
    const imageWidth = nodesBounds.width + 100;
    const imageHeight = nodesBounds.height + 100;

    const viewport = getViewportForBounds(
      nodesBounds,
      imageWidth,
      imageHeight,
      0.5,
      2,
      0.1
    );

    const viewportNode = document.querySelector(
      ".react-flow__viewport"
    ) as HTMLElement;

    if (viewportNode) {
      toPng(viewportNode, {
        backgroundColor: getComputedStyle(document.documentElement).getPropertyValue("--visualize-bg-color").trim(),
        width: imageWidth,
        height: imageHeight,
        style: {
          width: `${imageWidth}px`,
          height: `${imageHeight}px`,
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
        },
      }).then((dataUrl) => {
        const a = document.createElement("a");
        a.setAttribute("download", "schema-graph.png");
        a.setAttribute("href", dataUrl);
        a.click();
      });
    }
  }, [getNodes, theme]);

  useEffect(() => {
    registerExportGraph(onDownload);
  }, [onDownload, registerExportGraph]);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className="relative w-full h-full"
    >
      <div
        className="w-full h-full"
        style={{
          opacity: graphVisible ? 1 : 0,
          transition: graphVisible ? "opacity 0.4s ease-in" : "none",
        }}
      >
      <ReactFlow
        nodes={nodes}
        edges={animatedEdges}
        onNodeClick={onNodeClick}
        onNodeDragStart={onNodeDragStart}
        selectNodesOnDrag={false}
        onNodesChange={onNodeChange}
        onEdgesChange={onEdgeChange}
        deleteKeyCode={null}
        nodeTypes={nodeTypes}
        minZoom={0.05}
        maxZoom={5}
        onEdgeMouseEnter={(_, edge) => setHoveredEdgeId(edge.id)}
        onEdgeMouseLeave={() => setHoveredEdgeId(null)}
        onPaneClick={clearSelection}
      >
        <Background
          id="main-grid"
          variant={BackgroundVariant.Lines}
          lineWidth={0.02}
          gap={40}
          color="var(--reactflow-bg-main-pattern-color)"
        />
        <Background
          id="sub-grid"
          variant={BackgroundVariant.Cross}
          lineWidth={0.1}
          gap={80}
          color="var(--reactflow-bg-sub-pattern-color)"
        />
        <Controls />
      </ReactFlow>
      </div>

      {showLoader && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{
            opacity: graphVisible ? 0 : 1,
            transition: graphVisible ? "opacity 0.4s ease-in" : "none",
          }}
        >
          <img
            src="logo-mark.svg"
            alt="Loading visualization"
            className="w-full h-full"
            draggable="false"
          />
        </div>
      )}

      {openNodeDetailsPopup && selectedNode && (
        <NodeDetailsPopup
          nodeId={selectedNode.id}
          data={selectedNode.data as { nodeData?: NodeData }}
          hasParent={hasParent}
          childEdges={childEdges}
          onSelectParent={() => selectParent(selectedNode.id)}
          onSelectChild={(childIndex) =>
            selectChild(selectedNode.id, childIndex)
          }
          onClose={() => {
            setOpenNodeDetailsPopup(false);
          }}
        />
      )}
      {/*Error Message */}
      {errorMessage && showErrorPopup && (
        <div className="absolute bottom-[50px] left-[100px] flex items-center gap-2 px-3 py-2 bg-[var(--color-danger)] text-[var(--color-text-on-accent)] rounded-lg shadow-[var(--shadow-lg)]">
          <div className="text-xs font-medium tracking-wide">
            {errorMessage}
          </div>
          <button
            className="cursor-pointer hover:opacity-70 rounded p-0.5 transition-opacity"
            onClick={() => setShowErrorPopup(false)}
          >
            <CgClose size={14} />
          </button>
        </div>
      )}
      {matchCount > 1 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-[var(--node-bg-color)] px-2 py-1 rounded-lg border border-[var(--toolbar-border-color)] shadow-md">
          <button
            onClick={() => navigateMatch("prev")}
            className="p-0.5 rounded border border-transparent text-[var(--text-color)] hover:border-[var(--accent-color)] hover:text-[var(--accent-color)] cursor-pointer transition-all duration-200"
            title="Previous match"
          >
            <MdNavigateBefore size={14} />
          </button>
          <span className="text-[11px] text-[var(--text-secondary-color)] min-w-[32px] text-center font-medium">
            {currentMatchIndex + 1}/{matchCount}
          </span>
          <button
            onClick={() => navigateMatch("next")}
            className="p-0.5 rounded border border-transparent text-[var(--text-color)] hover:border-[var(--accent-color)] hover:text-[var(--accent-color)] cursor-pointer transition-all duration-200"
            title="Next match"
          >
            <MdNavigateNext size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

export default GraphView;
