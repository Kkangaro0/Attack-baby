/*
 * 打堡 · AI 读招档案回传地址（可选）
 *
 * 只在本机运行，或者直接由本项目的 Node 服务（node server.js / Render）提供网页时：
 * 留空即可。服务器配置好 GITHUB_RECORDS_TOKEN 与 GITHUB_RECORDS_REPO 后，
 * 网页会自动使用同源的 /api/ai-records。
 *
 * 如果是 GitHub Pages 等纯静态托管：
 * 1. 另把本项目部署到支持 Node 的服务（例如 Render）；
 * 2. 在那个服务里配置 GITHUB_RECORDS_TOKEN / GITHUB_RECORDS_REPO；
 * 3. 把下面的地址改成那个服务的地址（带不带末尾 / 都可以）。
 *
 * 注意：这里只填服务地址，绝对不要把 GitHub Token 写在这里或任何前端文件里。
 */
window.DABAO_AI_UPLOAD_ENDPOINT = '';
