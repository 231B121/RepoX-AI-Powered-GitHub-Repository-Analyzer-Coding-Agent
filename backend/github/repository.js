const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const octokit = require("./client");

const execFileAsync = promisify(execFile);

function isRateLimitError(err) {
  return (
    err?.status === 403 ||
    err?.status === 429 ||
    Boolean(err?.message && err.message.toLowerCase().includes("rate limit"))
  );
}

function getPublicGitUrl(owner, repo) {
  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  return `https://github.com/${safeOwner}/${safeRepo}.git`;
}

async function getDefaultBranchViaGit(owner, repo) {
  const { stdout } = await execFileAsync(
    "git",
    ["ls-remote", "--symref", getPublicGitUrl(owner, repo), "HEAD"],
    { timeout: 15000 }
  );
  const match = stdout.match(/^ref:\s+refs\/heads\/([^\s]+)\s+HEAD/m);
  return match ? match[1] : "main";
}

async function getFileTreeViaGit(owner, repo, branch) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "repox-tree-"));
  try {
    const cloneArgs = [
      "clone",
      "--quiet",
      "--depth",
      "1",
      "--filter=blob:none",
      "--no-checkout",
    ];
    if (branch) {
      cloneArgs.push("--branch", branch);
    }
    cloneArgs.push(getPublicGitUrl(owner, repo), tmpDir);

    await execFileAsync("git", cloneArgs, { timeout: 30000 });
    const { stdout } = await execFileAsync("git", ["-C", tmpDir, "ls-tree", "-r", "HEAD"], {
      timeout: 15000,
      maxBuffer: 10 * 1024 * 1024,
    });

    return stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const tabIndex = line.indexOf("\t");
        if (tabIndex === -1) return null;
        const meta = line.slice(0, tabIndex).split(/\s+/);
        const filePath = line.slice(tabIndex + 1);
        if (meta[1] !== "blob" || !filePath) return null;
        return { path: filePath, size: 0 };
      })
      .filter(Boolean);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function getRepositoryMetadata(owner, repo) {
  try {
    const { data } = await octokit.repos.get({
      owner,
      repo,
    });

    return {
      name: data.name,
      fullName: data.full_name,
      description: data.description,
      defaultBranch: data.default_branch,
      language: data.language,
      stars: data.stargazers_count,
      isPrivate: data.private,
    };
  } catch (err) {
    if (!isRateLimitError(err)) throw err;

    console.warn(`[GitHub] Rate limit hit on metadata for ${owner}/${repo}, falling back to git ls-remote`);
    const defaultBranch = await getDefaultBranchViaGit(owner, repo);
    return {
      name: repo,
      fullName: `${owner}/${repo}`,
      description: null,
      defaultBranch,
      language: null,
      stars: 0,
      isPrivate: false,
    };
  }
}

async function getFileTree(owner, repo, branch) {
  try {
    // Step 1: Resolve branch name to a commit SHA
    const { data: branchData } = await octokit.repos.getBranch({
      owner,
      repo,
      branch,
    });

    const treeSha = branchData.commit.sha;

    // Step 2: Fetch the full recursive tree
    const { data } = await octokit.git.getTree({
      owner,
      repo,
      tree_sha: treeSha,
      recursive: "true",
    });

    if (data.truncated) {
      console.warn(
        `File tree for ${owner}/${repo} was truncated by GitHub`
      );
    }

    return data.tree
      .filter((item) => item.type === "blob")
      .map((item) => ({
        path: item.path,
        size: item.size,
      }));
  } catch (err) {
    if (!isRateLimitError(err)) throw err;

    console.warn(`[GitHub] Rate limit hit on file tree for ${owner}/${repo}, falling back to git ls-tree`);
    return getFileTreeViaGit(owner, repo, branch);
  }
}

async function fetchRawFileContent(owner, repo, path, ref) {
  const encodedPath = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const branchRef = encodeURIComponent(ref || "HEAD");
  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${branchRef}/${encodedPath}`;

  const response = await fetch(rawUrl);
  if (!response.ok) {
    throw new Error(`Raw GitHub fetch failed (${response.status}) for ${path}`);
  }
  return response.text();
}

async function getFileContent(owner, repo, path, ref) {
  const hasToken = Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim());

  // Unauthenticated scans consume the 60 req/hr REST API quota rapidly; fetch raw content first for public repos.
  if (!hasToken) {
    try {
      return await fetchRawFileContent(owner, repo, path, ref);
    } catch {
      // Fall through to Octokit if raw fetch fails
    }
  }

  try {
    const { data } = await octokit.repos.getContent({
      owner,
      repo,
      path,
      ref,
    });

    if (Array.isArray(data) || data.type !== "file") {
      throw new Error(`${path} is not a file`);
    }

    // GitHub returns file content as base64-encoded
    return Buffer.from(data.content, "base64").toString("utf-8");
  } catch (err) {
    if (hasToken && isRateLimitError(err)) {
      return fetchRawFileContent(owner, repo, path, ref);
    }
    throw err;
  }
}

module.exports = {
  getRepositoryMetadata,
  getFileTree,
  getFileContent,
};