#!/bin/bash
# Configuração única da publicação automática GitHub -> Firebase Hosting.
# Roda no Cloud Shell, logado como dono do projeto. Não imprime a chave.
set -e
PROJ=marketing-bb-asset
SA=github-deploy
EMAIL="$SA@$PROJ.iam.gserviceaccount.com"
REPO=mktbbasset/plataforma

gcloud config set project "$PROJ" -q
gcloud services enable iam.googleapis.com cloudresourcemanager.googleapis.com firebasehosting.googleapis.com serviceusage.googleapis.com -q

gcloud iam service-accounts describe "$EMAIL" >/dev/null 2>&1 || gcloud iam service-accounts create "$SA" --display-name="Publicacao automatica (GitHub)" -q
gcloud projects add-iam-policy-binding "$PROJ" --member="serviceAccount:$EMAIL" --role="roles/firebasehosting.admin" --condition=None -q >/dev/null
gcloud projects add-iam-policy-binding "$PROJ" --member="serviceAccount:$EMAIL" --role="roles/serviceusage.serviceUsageConsumer" --condition=None -q >/dev/null
rm -f /tmp/chave.json
gcloud iam service-accounts keys create /tmp/chave.json --iam-account="$EMAIL" -q
echo "ETAPA 1 OK: conta de servico e chave criadas"

echo "Agora o login do GitHub: aparece um codigo, aperte Enter e autorize no navegador."
gh auth login --hostname github.com --git-protocol https --web --scopes "repo,workflow"
gh auth setup-git
gh secret set FIREBASE_SERVICE_ACCOUNT --repo "$REPO" < /tmp/chave.json
rm -f /tmp/chave.json
echo "ETAPA 2 OK: segredo guardado no GitHub e chave apagada do Cloud Shell"

cd ~/plataforma
git config user.name "mktbbasset"
git config user.email "mktbbasset@gmail.com"
git pull --rebase -q origin main
mkdir -p .github/workflows
cat > .github/workflows/publicar-firebase.yml <<'EOY'
name: Publicar no Firebase Hosting
on:
  push:
    branches: [main]
concurrency:
  group: publicar-firebase
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  publicar:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: FirebaseExtended/action-hosting-deploy@v0
        with:
          firebaseServiceAccount: ${{ secrets.FIREBASE_SERVICE_ACCOUNT }}
          projectId: marketing-bb-asset
          channelId: live
EOY
git add .github/workflows/publicar-firebase.yml
git commit -q -m "Publicação automática no Firebase Hosting a cada envio ao main"
git push origin HEAD:main
echo "ETAPA 3 OK: fluxo de publicacao enviado ao GitHub"
yes | gh auth logout --hostname github.com || true
echo "FIM"
