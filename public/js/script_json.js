const API_BASE = "http://172.22.0.152:3000/api/v1";

let fechaSeleccionada = new Date(); 
let fechaActual = new Date(); 
let profesoresCache = [];
let gruposCache = [];

function unwrapData(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.data)) return payload.data;
    return [];
}

// Elementos DOM
const domElements = {
    tituloFecha: document.getElementById('tituloFecha'),
    tablaBody: document.getElementById('tablaBody'),
    modal: document.getElementById('modalAusencia'),
    selectProfesor: document.getElementById('selectProfesor'),
    calendarGrid: document.getElementById('calendarGrid'),
    currentMonthDisplay: document.getElementById('currentMonth'),
    inputFecha: document.getElementById('inputFecha'),
    loadingOverlay: document.getElementById('loadingOverlay'),
    // Métricas
    metricsLogContainer: document.getElementById('metricsLogContainer'),
    metricTotal: document.getElementById('metricTotal')
};

function logProcess(type, detail, timeMs) {
    const row = document.createElement('div');
    row.style.marginBottom = '4px';
    row.style.paddingBottom = '4px';
    row.style.borderBottom = '1px dashed #333';
    
    let color = '#fff';
    // Colores basados en palabras clave funcionales
    if (type.includes('Carga') || type.includes('Petición')) color = '#4da6ff'; // Azul: Datos/Red
    if (type.includes('Inserción') || type.includes('Eliminación') || type.includes('Guardado') || type.includes('Registro')) color = '#00ff9d'; // Verde: Modificaciones
    if (type.includes('Renderizado') || type.includes('Vista')) color = '#ffb366'; // Naranja: Visual
    
    row.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="color:${color}; font-weight:bold;">${type}</span>
            <span style="color:#00ff9d;">${timeMs} ms</span>
        </div>
        <div style="color:#888; font-size:0.7rem;">${detail}</div>
    `;
    domElements.metricsLogContainer.appendChild(row);
    domElements.metricsLogContainer.scrollTop = domElements.metricsLogContainer.scrollHeight;
}

function clearMetricsLog() {
    domElements.metricsLogContainer.innerHTML = '';
}

const diasSemana = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

// --- 1. SOCKET.IO & INICIO ---
const SOCKET_URL = `${window.location.protocol}//${window.location.hostname}:${window.location.port || "3000"}`;
const socket = io(SOCKET_URL);

socket.on("connect", () => console.log("🟢 Conectado TR (JSON Client)"));
socket.on("datos-actualizados", () => {
    mostrarToast();
    cargarDatos(fechaSeleccionada);
});

socket.on("usuarios-conectados", (count) => {
    const container = document.getElementById('usersConnectedContainer');
    if(container) {
        container.innerHTML = '';
        for(let i=0; i<count; i++) {
            container.innerHTML += '<i class="ph-fill ph-user"></i>';
        }
    }
    const textCount = document.getElementById('usersCountText');
    if(textCount) textCount.innerText = count;
});

async function actualizarTotalProfesores() {
    try {
        const res = await fetch(`${API_BASE}/profesores`);
        const profesJson = await res.json();
        const profes = unwrapData(profesJson);
        const el = document.getElementById('totalProfesores');
        if(el) el.innerText = profes.length;
        profesoresCache = profes;
    } catch(e) { console.error("Error fetching professors count", e); }
}

document.addEventListener('DOMContentLoaded', () => {
    // Al iniciar, cargamos los datos usando la lógica por defecto (o JSON si se prefiere por defecto)
    cargarDatos(fechaSeleccionada);
    renderCalendar();
});

// --- 2. LÓGICA DE DATOS Y MÉTRICAS ---
async function cargarDatos(fecha) {
    const fechaStr = fecha.toISOString().split('T')[0]; 
    const diaStr = diasSemana[fecha.getDay()];
    
    // UI Updates Pre-Load
    const esHoy = fecha.toDateString() === new Date().toDateString();
    domElements.tituloFecha.innerText = esHoy ? "Hoy" : `${diaStr}, ${fecha.getDate()} ${meses[fecha.getMonth()]}`;
    actualizarBotonesFiltro(esHoy);

    // INICIO TIMER GLOBAL
    const t0_Global = performance.now();

    // Limpiar logs anteriores si es una carga principal
    clearMetricsLog();

    // 1. Mostrar Spinner (Fuerza visualización mínima)
    domElements.loadingOverlay.classList.add('visible');
    
    // Promesa para forzar retardo mínimo de 400ms (para que se vea la animación)
    const minLoadTime = new Promise(resolve => setTimeout(resolve, 400));
    
    try {
        const t0_Async = performance.now();
        const urlAusencias = `${API_BASE}/ausencias?fecha=${fechaStr}`;
        const urlProfesores = `${API_BASE}/profesores`;
        const urlGrupos = `${API_BASE}/grupos`;

        const [resAusencias, resProfesores, resGrupos, _] = await Promise.all([
            fetch(urlAusencias),
            fetch(urlProfesores),
            fetch(urlGrupos),
            minLoadTime
        ]);

        const ausenciasJson = await resAusencias.json();
        const profesoresJson = await resProfesores.json();
        const gruposJson = await resGrupos.json();

        const ausenciasRaw = unwrapData(ausenciasJson);
        const profesores = unwrapData(profesoresJson);
        const grupos = unwrapData(gruposJson);

        profesoresCache = profesores;
        gruposCache = grupos;

        const ausencias = ausenciasRaw.map(a => {
            const profesor = profesores.find(p => p.id === a.profesor_id);
            const grupo = grupos.find(g => g.id === a.grupo_id);
            return {
                id: a.id,
                profesor: profesor ? { nombre: profesor.nombre, apellidos: profesor.apellidos } : { nombre: 'Desconocido', apellidos: '' },
                hora: a.hora_inicio + 'º',
                tarea: a.tarea,
                grupo: grupo ? grupo.nombre : '',
                fecha: a.fecha
            };
        });

        const guardias = [];

        const t1_Async = performance.now();

        logProcess('Carga de datos de ausencias (API externa)', urlAusencias, (t1_Async - t0_Async).toFixed(2));

        const t0_Sync = performance.now();
        renderizarTabla(guardias, ausencias);
        const t1_Sync = performance.now();

        logProcess('Renderizado de tabla de guardias', 'Actualización visual', (t1_Sync - t0_Sync).toFixed(2));

        // Actualizar Métricas en Pantalla
        const timeTotal = (performance.now() - t0_Global).toFixed(2);
        domElements.metricTotal.innerText = `${timeTotal} ms`;

        // Colorear métricas según rendimiento
        domElements.metricTotal.style.color = timeTotal > 1000 ? '#ff4444' : '#00ff9d';

    } catch (error) {
        console.error("Error cargando datos:", error);
        logProcess('Error', error.message, 0);
    } finally {
        // Ocultar Spinner
        domElements.loadingOverlay.classList.remove('visible');
    }
}

function renderizarTabla(guardias, ausencias) {
    domElements.tablaBody.innerHTML = "";
    const horas = ['1º', '2º', '3º', '4º', '5º', '6º'];

    horas.forEach(hora => {
        const guardiasHora = guardias.filter(g => g.hora === hora);
        const ausenciasHora = ausencias.filter(a => a.hora === hora);

        // Render Profesores de Guardia
        let htmlGuardias = "";
        
        if (guardiasHora.length > 0) {
            htmlGuardias = guardiasHora.map(g => {
                // Si status es 'ausente', significa que está cubriendo una guardia
                const claseEstado = g.status === 'ausente' ? 'ausente' : 'disponible';
                // Icono: Persona (User) para disponible, Flecha para asignado
                const icono = g.status === 'ausente' ? 'ph-arrow-right' : 'ph-user';
                
                return `
                <div class="profesor-tag ${claseEstado}">
                    <i class="ph-bold ${icono} icon-lg"></i>
                    <div class="profe-texto">
                        <span class="profe-nombre">${g.profesor.nombre}</span>
                        <span class="profe-apellidos">${g.profesor.apellidos}</span>
                    </div>
                </div>`;
            }).join('');
        } else {
            htmlGuardias = '<span style="color:var(--text-light); font-size:0.9rem; font-style:italic">Sin asignaciones</span>';
        }

        // Render Ausencias (Lado derecho de la tabla)
        let htmlAusencias = ausenciasHora.length > 0
            ? '<div class="ausencias-grid">' + ausenciasHora.map(a => `
                <div class="ausencia-card" style="position:relative;">
                    <button onclick="borrarAusencia('${a.id}')" class="btn-borrar-ausencia" title="Borrar">
                        <i class="ph-bold ph-trash"></i>
                    </button>
                    <div class="ausencia-header">
                        <span class="grupo-badge-lg">${a.grupo}</span>
                    </div>
                    <div class="ausencia-info">
                        <span class="ausencia-nombre">${a.profesor.nombre}</span>
                        <span class="ausencia-apellidos">${a.profesor.apellidos}</span>
                    </div>
                    <div class="ausencia-tarea-box" title="${a.tarea}">
                        <i class="ph-bold ph-notebook"></i>
                        <span>${a.tarea}</span>
                    </div>
                </div>
            `).join('') + '</div>'
            : '<span style="color:var(--text-light); font-size:0.9rem;">Sin incidencias</span>';

        domElements.tablaBody.innerHTML += `
            <tr>
                <td>
                    <div class="hora-indicator" style="margin-bottom: 10px; font-weight: 700; font-size: 1.1em; color: var(--text-main); border-bottom: 1px solid var(--border); padding-bottom: 5px;">
                        ${hora} Hora
                    </div>
                    ${htmlGuardias}
                </td>
                <td>${htmlAusencias}</td>
            </tr>
        `;
    });
}

// --- 3. CALENDARIO LÓGICA ---
function renderCalendar() {
    const year = fechaActual.getFullYear();
    const month = fechaActual.getMonth();
    
    domElements.currentMonthDisplay.innerText = `${meses[month]} ${year}`;
    domElements.calendarGrid.innerHTML = '';

    const shortDays = ['Do','Lu','Ma','Mi','Ju','Vi','Sa'];
    shortDays.forEach(d => domElements.calendarGrid.innerHTML += `<div class="cal-day-name">${d}</div>`);

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let i = 0; i < firstDay; i++) {
        domElements.calendarGrid.innerHTML += `<div class="cal-day empty"></div>`;
    }

    for (let i = 1; i <= daysInMonth; i++) {
        const div = document.createElement('div');
        div.className = 'cal-day';
        div.innerText = i;
        
        const thisDate = new Date(year, month, i);
        if (thisDate.toDateString() === fechaSeleccionada.toDateString()) {
            div.classList.add('active');
        }

        div.onclick = () => {
            fechaSeleccionada = new Date(year, month, i);
            cargarDatos(fechaSeleccionada); 
            renderCalendar(); 
        };
        
        domElements.calendarGrid.appendChild(div);
    }
}

document.getElementById('prevMonth').onclick = () => {
    fechaActual.setMonth(fechaActual.getMonth() - 1);
    renderCalendar();
};
document.getElementById('nextMonth').onclick = () => {
    fechaActual.setMonth(fechaActual.getMonth() + 1);
    renderCalendar();
};

// --- 4. INTERACTIVIDAD ---
function seleccionarDia(modo) {
    const hoy = new Date();
    if (modo === 'hoy') fechaSeleccionada = hoy;
    if (modo === 'manana') {
        const manana = new Date(hoy);
        manana.setDate(hoy.getDate() + 1);
        fechaSeleccionada = manana;
    }
    fechaActual = new Date(fechaSeleccionada);
    renderCalendar();
    cargarDatos(fechaSeleccionada);
}

function actualizarBotonesFiltro(esHoy) {
    document.getElementById('btnHoy').classList.toggle('active', esHoy);
    document.getElementById('btnManana').classList.remove('active'); 
}

// Modal
async function abrirModal() {
    domElements.modal.style.display = 'flex';
    domElements.inputFecha.value = fechaSeleccionada.toISOString().split('T')[0];

    if (profesoresCache.length === 0) {
        try {
            const t0 = performance.now();
            const res = await fetch(`${API_BASE}/profesores`);
            const profesJson = await res.json();
            profesoresCache = unwrapData(profesJson);
            const t1 = performance.now();
            logProcess('Carga de listado de profesores', `${API_BASE}/profesores`, (t1 - t0).toFixed(2));
        } catch(e) { console.error("Error profes:", e); }
    }

    if (gruposCache.length === 0) {
        try {
            const res = await fetch(`${API_BASE}/grupos`);
            const gruposJson = await res.json();
            gruposCache = unwrapData(gruposJson);
        } catch(e) { console.error("Error grupos:", e); }
    }

    // 2. Renderizar si es necesario (si el select está vacío o solo tiene el placeholder)
    if (domElements.selectProfesor.options.length <= 1 && profesoresCache.length > 0) {
        const t0_DOM = performance.now();
        domElements.selectProfesor.innerHTML = '<option value="">Selecciona profesor...</option>';
        profesoresCache.forEach(p => {
            domElements.selectProfesor.innerHTML += `<option value="${p.id || p._id}">${p.apellidos}, ${p.nombre}</option>`;
        });
        const t1_DOM = performance.now();
        logProcess('Renderizado de selector de profesores', 'Opciones del formulario', (t1_DOM - t0_DOM).toFixed(2));
    }
}

function cerrarModal() {
    domElements.modal.style.display = 'none';
}

document.getElementById('formAusencia').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const profesorId = domElements.selectProfesor.value;
    const fecha = domElements.inputFecha.value; 
    const horaStr = document.getElementById('selectHora').value;
    const grupoNombre = document.getElementById('inputGrupo').value;
    const tarea = document.getElementById('inputTarea').value;

    try {
        const horaInt = parseInt(horaStr, 10);

        if (gruposCache.length === 0) {
            const resGrupos = await fetch(`${API_BASE}/grupos`);
            const gruposJson = await resGrupos.json();
            gruposCache = unwrapData(gruposJson);
        }

        let grupo = gruposCache.find(g => g.nombre === grupoNombre);
        if (!grupo) {
            const resNuevoGrupo = await fetch(`${API_BASE}/grupos`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ nombre: grupoNombre })
            });
            const grupoJson = await resNuevoGrupo.json();
            const nuevos = unwrapData(grupoJson);
            grupo = Array.isArray(nuevos) && nuevos.length > 0 ? nuevos[0] : grupoJson;
            gruposCache.push(grupo);
        }

        const nuevaAusencia = {
            profesor_id: parseInt(profesorId, 10),
            grupo_id: grupo.id,
            hora_inicio: horaInt,
            hora_fin: horaInt,
            tarea: tarea,
            fecha: fecha
        };

        const t0 = performance.now();
        await fetch(`${API_BASE}/ausencias`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(nuevaAusencia)
        });
        const t1 = performance.now();

        logProcess('Registro de nueva ausencia', `${API_BASE}/ausencias`, (t1 - t0).toFixed(2));

        cerrarModal();
        e.target.reset();
        mostrarToast("Ausencia guardada");
        
        // Recargar datos inmediatamente
        cargarDatos(fechaSeleccionada);
    } catch(error) {
        alert("Error al guardar");
    }
});

function mostrarToast(msg = "Datos actualizados en tiempo real") {
    const toast = document.getElementById("toast");
    toast.querySelector('span').innerText = msg;
    toast.classList.add("show");
    setTimeout(() => toast.classList.remove("show"), 3000);
}

window.onclick = (e) => {
    if (e.target == domElements.modal) cerrarModal();
    if (e.target == modalConfirmacion) cerrarModalConfirmacion();
}

// --- NUEVAS FUNCIONES ---

let idAusenciaABorrar = null;
const modalConfirmacion = document.getElementById('modalConfirmacion');

function borrarAusencia(id) {
    idAusenciaABorrar = id;
    modalConfirmacion.style.display = 'flex';
}

function cerrarModalConfirmacion() {
    modalConfirmacion.style.display = 'none';
    idAusenciaABorrar = null;
}

async function confirmarBorrado() {
    if (!idAusenciaABorrar) return;
    
    const id = idAusenciaABorrar;
    cerrarModalConfirmacion(); // Cerramos modal inmediatamente para mejor UX

    try {
        const t0 = performance.now();
        await fetch(`${API_BASE}/ausencias/${id}`, { method: "DELETE" });
        const t1 = performance.now();
        logProcess('Eliminación de ausencia', `${API_BASE}/ausencias/${id}`, (t1 - t0).toFixed(2));
        mostrarToast("Ausencia eliminada");
        
        // Recargar datos inmediatamente
        cargarDatos(fechaSeleccionada);
    } catch (e) {
        console.error(e);
        alert("Error al borrar");
    }
}

// --- SIDEBAR TOGGLE ---
function toggleSidebar() {
    const sidebar = document.querySelector('.sidebar');
    sidebar.classList.toggle('expanded');
    
    // Si queremos rotar el icono, podemos hacerlo por CSS (como ya está definido)
    // Opcionalmente podemos guardar el estado en localStorage si se desea
}

// --- CARGA DE DATOS ---
window.cargarCSV = function() {
    console.log("Cargar CSV clickeado");
    window.location.href = 'index_csv.html';
};

window.cargarJSON = function() {
    console.log("Cargar JSON clickeado - Actualizando vista...");
    mostrarToast("Modo JSON Activo");
};

window.cargarExcel = function() {
    console.log("Cargar Excel clickeado");
    window.location.href = 'index_excel.html';
};

window.cargarMongoDB = function() {
    console.log("Cargar MongoDB clickeado - Volviendo al index principal");
    window.location.href = 'index.html';
};
