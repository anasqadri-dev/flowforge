import { state } from '../core/state.js';

let editor = null;
let importing = false;
const drawflowToAppId = new Map();

const nodePorts = {
    'Manual Start': { inputs: 0, outputs: 1 }, 'Timer (Schedule)': { inputs: 0, outputs: 1 },
    'Read File': { inputs: 1, outputs: 1 },
    'HTTP Request': { inputs: 1, outputs: 1 }, 'Transform Data': { inputs: 1, outputs: 1 },
    'Set Variable': { inputs: 1, outputs: 1 }, 'Wait': { inputs: 1, outputs: 1 },
    'Condition': { inputs: 1, outputs: 2 }, 'Loop': { inputs: 1, outputs: 1 },
    'Send Notification': { inputs: 1, outputs: 0 }, 'Write to Log': { inputs: 1, outputs: 0 }
};

const icons = {
    'Manual Start':'play','Timer (Schedule)':'clock','HTTP Request':'globe',
    'Transform Data':'sliders-horizontal','Set Variable':'variable','Wait':'timer',
    'Condition':'git-branch','Loop':'repeat','Send Notification':'bell','Write to Log':'file-text',
    'CSV Parse':'file-spreadsheet','CSV Generate':'file-spreadsheet','Read File':'file-input','Create File':'file-output','Run Sub-workflow':'workflow','JSON Parse':'braces','JSON Stringify':'code','Merge Data':'combine','Validate JSON':'shield-check',
    'Filter Array':'list-filter','Array Length':'list-ordered','Format Text':'text',
    'Replace Text':'replace','Split Text':'scissors','Join Text':'list','Math Operation':'calculator',
    'Random Number':'shuffle','Generate UUID':'fingerprint','Current Date & Time':'calendar-clock',
    'URL Encode':'link','URL Decode':'unlink','Base64 Encode':'lock','Base64 Decode':'unlock'
};

function drawflowNodeId(index) { return String(index + 1); }
export function getDrawflowEditor() { return editor; }
export function isImportingDrawflow() { return importing; }

function escapeHTML(value = '') {
    return String(value).replace(/[&<>"']/g, character => ({
        '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    })[character]);
}

export function createDrawflowNodeHtml(type, config = {}) {
    const icon = icons[type] || 'workflow';
    const suffix = type === 'HTTP Request' && config.method ? ' · ' + config.method
        : type === 'Wait' && config.seconds !== undefined ? ' · ' + config.seconds + 's'
        : type === 'Set Variable' && config.name ? ' · ' + config.name
        : type === 'Loop' && config.count ? ' · ' + config.count + ' iterations' : '';
    return '<div class="drawflow-node-inner"><span class="node-icon"><i data-lucide="' + escapeHTML(icon) + '" aria-hidden="true"></i></span><span class="node-text">' + escapeHTML(type) + escapeHTML(suffix) + '</span></div>';
}

export function getNodePortCounts(type) {
    return nodePorts[type] || { inputs: 1, outputs: 1 };
}

export function getAppNodeId(drawflowId) {
    // First check the saved ID mapping.
    const mappedId = drawflowToAppId.get(String(drawflowId));

    if (mappedId) return mappedId;

    // Fallback: check Drawflow editor safely.
    try {
        const node = editor?.getNodeFromId(drawflowId);
        return node?.data?.appNodeId || null;
    } catch (error) {
        console.warn('Could not resolve Drawflow node:', drawflowId, error);
        return null;
    }
}
export function registerDrawflowNode(drawflowId, appNodeId) {
    drawflowToAppId.set(String(drawflowId), appNodeId);
}

export function exportStateToDrawflow() {
    const data = {};
    const ids = new Map();
    state.nodes.forEach((node, index) => ids.set(node.id, drawflowNodeId(index)));
    state.nodes.forEach((node, index) => {
        const id = drawflowNodeId(index);
        const ports = getNodePortCounts(node.type);
        const inputs = {}, outputs = {};
        for (let i = 1; i <= ports.inputs; i++) inputs['input_' + i] = { connections: [] };
        for (let i = 1; i <= ports.outputs; i++) outputs['output_' + i] = { connections: [] };
        data[id] = {
            id: Number(id), name: node.type,
            data: { appNodeId: node.id, nodeType: node.type, config: structuredClone(node.config || {}) },
            class: node.type.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            html: createDrawflowNodeHtml(node.type, node.config || {}), typenode: false,
            inputs, outputs, pos_x: Number(node.x) || 0, pos_y: Number(node.y) || 0
        };
    });
    state.connections.forEach(edge => {
        const sourceId = ids.get(edge.from), targetId = ids.get(edge.to);
        if (!sourceId || !targetId) return;
        const source = data[sourceId], target = data[targetId];
        const output = edge.branch === 'false' || edge.sourceHandle === 'output_2' ? 'output_2' : 'output_1';
        const input = 'input_1';
        if (!source.outputs[output] || !target.inputs[input]) return;
        source.outputs[output].connections.push({ node: targetId, output: input });
        target.inputs[input].connections.push({ node: sourceId, input: output });
    });
    return { drawflow: { Home: { data } } };
}

export function renderDrawflowFromState() {
    if (!editor) return;
    importing = true;
    try {
        const exported = exportStateToDrawflow();
        editor.import(exported);
        drawflowToAppId.clear();
        Object.values(exported.drawflow.Home.data).forEach(node => drawflowToAppId.set(String(node.id), node.data.appNodeId));
    } finally { importing = false; }
}

export function initDrawflow(containerId = 'drawflow-container') {
    const container = document.getElementById(containerId);
    if (!container || !window.Drawflow) {
        console.error('Drawflow container or library is unavailable.');
        return null;
    }
    if (editor) editor = null;
    editor = new window.Drawflow(container);
    editor.reroute = true;
    editor.zoom_max = 1.6;
    editor.zoom_min = 0.5;
    editor.zoom_value = 0.1;
    editor.start();
    renderDrawflowFromState();
    window.__flowforgeEditor = editor;
    return editor;
}
