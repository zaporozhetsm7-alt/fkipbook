const token = location.pathname.split('/').pop();

function formatDate(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

function formatDuration(start, end) {
  if (!start || !end) return '–';
  const secs = Math.round((new Date(end) - new Date(start)) / 1000);
  if (secs < 60) return secs + 's';
  return Math.floor(secs / 60) + 'min ' + (secs % 60) + 's';
}

async function loadDashboard() {
  try {
    const res = await fetch('/api/dashboard/' + token);
    if (!res.ok) {
      document.getElementById('pdf-name').textContent = 'Dashboard introuvable';
      return;
    }
    const data = await res.json();
    render(data);
  } catch (e) {
    document.getElementById('pdf-name').textContent = 'Erreur de chargement';
  }
}

function render(data) {
  document.title = 'Dashboard – ' + data.pdf.name;
  document.getElementById('pdf-name').textContent = data.pdf.name;
  document.getElementById('pdf-date').textContent = 'Déposé le ' + formatDate(data.pdf.uploadDate);
  document.getElementById('stat-visitors').textContent = data.stats.totalVisitors;
  document.getElementById('stat-pageviews').textContent = data.stats.totalPageViews;
  document.getElementById('stat-pages').textContent = data.pdf.pageCount || '–';

  // Chart
  const timeData = data.stats.avgTimePerPage;
  if (timeData.length > 0) {
    const ctx = document.getElementById('time-chart').getContext('2d');
    new Chart(ctx, {
      type: 'bar',
      data: {
        labels: timeData.map(d => 'P.' + d.page_number),
        datasets: [{
          label: 'Temps moyen (s)',
          data: timeData.map(d => d.avg_seconds),
          backgroundColor: 'rgba(108,99,255,.7)',
          borderColor: 'rgba(108,99,255,1)',
          borderWidth: 1,
          borderRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => `${ctx.parsed.y}s (${timeData[ctx.dataIndex].views} vue(s))`
            }
          }
        },
        scales: {
          x: { ticks: { color: '#7a7f9a' }, grid: { color: 'rgba(45,48,80,.4)' } },
          y: { ticks: { color: '#7a7f9a' }, grid: { color: 'rgba(45,48,80,.4)' }, beginAtZero: true }
        }
      }
    });
  } else {
    document.getElementById('chart-container').hidden = true;
    document.getElementById('no-data').hidden = false;
  }

  // Visits table
  const tbody = document.getElementById('visits-body');
  if (data.recentVisits.length === 0) {
    document.getElementById('visits-table').hidden = true;
    document.getElementById('no-visits').hidden = false;
  } else {
    data.recentVisits.forEach(v => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${v.session_id.slice(0, 8)}…</td>
        <td>${v.ip || '–'}</td>
        <td>${formatDate(v.started_at)}</td>
        <td>${formatDuration(v.started_at, v.ended_at)}</td>
      `;
      tbody.appendChild(tr);
    });
  }
}

loadDashboard();
// Auto-refresh every 30s
setInterval(loadDashboard, 30000);
