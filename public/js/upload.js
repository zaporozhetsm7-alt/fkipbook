const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const uploadProgress = document.getElementById('upload-progress');
const progressFill = document.getElementById('progress-fill');
const progressText = document.getElementById('progress-text');
const resultCard = document.getElementById('result-card');

dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file && file.type === 'application/pdf') uploadFile(file);
  else alert('Veuillez déposer un fichier PDF.');
});

fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) uploadFile(fileInput.files[0]);
});

function uploadFile(file) {
  const formData = new FormData();
  formData.append('pdf', file);

  dropZone.hidden = true;
  uploadProgress.hidden = false;

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/upload');

  xhr.upload.addEventListener('progress', e => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      progressFill.style.width = pct + '%';
      progressText.textContent = `Envoi en cours… ${pct}%`;
    }
  });

  xhr.addEventListener('load', () => {
    if (xhr.status === 200) {
      const data = JSON.parse(xhr.responseText);
      showResult(data);
    } else {
      alert('Erreur lors de l\'envoi. Veuillez réessayer.');
      dropZone.hidden = false;
      uploadProgress.hidden = true;
    }
  });

  xhr.addEventListener('error', () => {
    alert('Erreur réseau. Veuillez réessayer.');
    dropZone.hidden = false;
    uploadProgress.hidden = true;
  });

  xhr.send(formData);
}

function showResult(data) {
  uploadProgress.hidden = true;
  resultCard.hidden = false;

  const base = window.location.origin;
  const viewerUrl = base + data.viewerUrl;
  const dashboardUrl = base + data.dashboardUrl;

  document.getElementById('viewer-url').value = viewerUrl;
  document.getElementById('dashboard-url').value = dashboardUrl;
  document.getElementById('open-viewer').href = viewerUrl;
  document.getElementById('open-dashboard').href = dashboardUrl;
}

function copyUrl(inputId) {
  const input = document.getElementById(inputId);
  input.select();
  navigator.clipboard.writeText(input.value).catch(() => document.execCommand('copy'));
  const btn = input.nextElementSibling;
  const orig = btn.textContent;
  btn.textContent = '✓ Copié';
  setTimeout(() => btn.textContent = orig, 2000);
}
