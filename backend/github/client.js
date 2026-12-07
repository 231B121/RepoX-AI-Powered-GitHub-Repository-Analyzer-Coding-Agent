const { Octokit } = require("@octokit/rest");

const token = process.env.GITHUB_TOKEN ? process.env.GITHUB_TOKEN.trim() : "";

const octokit = new Octokit({
  ...(token ? { auth: token } : {}),
});

module.exports = octokit;
