import { useState, useEffect } from "react";
import "./App.css";
import Navbar from "./components/Navbar";
import RepoInputSection from "./components/RepoInputSection";
import RepoOverviewCard from "./components/RepoOverviewCard";
import ScanDashboard from "./components/ScanDashboard";
import IssuesExplorer from "./components/IssuesExplorer";
import { API_BASE_URL } from "./config";

function App() {
  // Repository Ingest State
  const [url, setUrl] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Scan State
  const [scanId, setScanId] = useState(null);
  const [scan, setScan] = useState(null);
  const [loadingScan, setLoadingScan] = useState(false);


  // AI Reasoning & Explanation State
  const [explainingIssueId, setExplainingIssueId] = useState(null);

  // AI Fix Generator State (mapped by issueId)
  const [generatingFixId, setGeneratingFixId] = useState(null);
  const [fixesByIssue, setFixesByIssue] = useState({});
  const [issueErrors, setIssueErrors] = useState({});

  // Sandbox Validation State (mapped by agentRunId)
  const [validatingByRunId, setValidatingByRunId] = useState({});
  const [validationsByRunId, setValidationsByRunId] = useState({});

  // GitHub Pull Request State (mapped by agentRunId)
  const [creatingPRByRunId, setCreatingPRByRunId] = useState({});
  const [prsByRunId, setPrsByRunId] = useState({});

  // Submit GitHub Repository URL for Ingestion
  async function handleSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();

    if (!url.trim()) {
      setError("Please enter a valid GitHub repository URL");
      return;
    }

    setError(null);
    setResult(null);
    setScanId(null);
    setScan(null);
    setFixesByIssue({});
    setIssueErrors({});
    setValidationsByRunId({});
    setCreatingPRByRunId({});
    setPrsByRunId({});
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE_URL}/api/repositories/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error?.message || "Failed to ingest repository. Please verify the URL.");
      } else {
        setResult(data);
      }
    } catch {
      setError(`Could not connect to backend server at ${API_BASE_URL}`);
    } finally {
      setLoading(false);
    }
  }

  // Trigger Diagnostic Scan
  async function handleStartScan() {
    if (!result?.repositoryId || loadingScan) return;
    setError(null);
    setLoadingScan(true);

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/repositories/${result.repositoryId}/scans`,
        { method: "POST" }
      );
      let data;
      try {
        data = await res.json();
      } catch {
        throw new Error(`Server returned HTTP ${res.status}. Scan could not be initialized.`);
      }

      if (!res.ok) {
        setError(data?.error?.message || "Could not start scan");
        return;
      }

      setScanId(data.scanId);
      // Pre-seed scan status so dashboard appears immediately with radar animation
      setScan({
        scan: {
          _id: data.scanId,
          status: data.status || "PENDING",
        },
        issues: [],
      });
    } catch (err) {
      setError(err.message || "Could not reach backend to start scan");
    } finally {
      setLoadingScan(false);
    }
  }

  // Poll Scan Status until COMPLETED or FAILED
  useEffect(() => {
    if (!scanId || scan?.scan?.status === "COMPLETED" || scan?.scan?.status === "FAILED") {
      return;
    }

    let isSubscribed = true;

    async function pollScanStatus() {
      try {
        const res = await fetch(`${API_BASE_URL}/api/scans/${scanId}`);
        const data = await res.json();

        if (!isSubscribed) return;

        if (!res.ok) {
          setError(data?.error?.message || "Could not fetch scan status");
          return;
        }
        setScan(data);
      } catch {
        if (isSubscribed) {
          setError("Could not reach backend while polling scan status");
        }
      }
    }

    // Trigger immediate check then poll every 2s
    pollScanStatus();
    const interval = setInterval(pollScanStatus, 2000);

    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [scanId, scan?.scan?.status]);

  // Request AI Explanation for an Issue
  async function handleExplain(issueId) {
    setExplainingIssueId(issueId);
    setError(null);
    setIssueErrors((prev) => ({ ...prev, [issueId]: null }));

    try {
      const res = await fetch(`${API_BASE_URL}/api/issues/${issueId}/analyze`, {
        method: "POST",
      });
      const data = await res.json();

      if (!res.ok) {
        const msg = data.error?.message || "Could not analyze issue with AI";
        setError(msg);
        setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
        return;
      }

      // Update issue in local scan state
      setScan((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          issues: prev.issues.map((issue) =>
            issue._id === issueId ? data.issue : issue
          ),
        };
      });
    } catch {
      const msg = "Could not reach backend for AI explanation";
      setError(msg);
      setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
    } finally {
      setExplainingIssueId(null);
    }
  }

  // Request AI Fix Generation
  async function handleGenerateFix(issueId) {
    setGeneratingFixId(issueId);
    setError(null);
    setIssueErrors((prev) => ({ ...prev, [issueId]: null }));

    try {
      const res = await fetch(`${API_BASE_URL}/api/issues/${issueId}/fix`, {
        method: "POST",
      });
      const data = await res.json();

      if (!res.ok) {
        const msg = data.error?.message || "Could not generate fix for this issue";
        setError(msg);
        setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
        return;
      }

      setFixesByIssue((prev) => ({
        ...prev,
        [issueId]: data,
      }));
    } catch {
      const msg = "Could not reach backend to generate fix";
      setError(msg);
      setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
    } finally {
      setGeneratingFixId(null);
    }
  }

  // Validate AI Fix in Sandbox Runner
  async function handleValidate(agentRunId, issueId) {
    if (!agentRunId) return;

    setValidatingByRunId((prev) => ({ ...prev, [agentRunId]: true }));
    setError(null);
    if (issueId) {
      setIssueErrors((prev) => ({ ...prev, [issueId]: null }));
    }

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/fixes/${agentRunId}/validate`,
        { method: "POST" }
      );
      const data = await res.json();

      if (!res.ok) {
        const msg = data.error?.message || "Could not validate fix in sandbox";
        setError(msg);
        if (issueId) setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
        return;
      }

      setValidationsByRunId((prev) => ({
        ...prev,
        [agentRunId]: data,
      }));
    } catch {
      const msg = "Could not reach backend to validate sandbox fix";
      setError(msg);
      if (issueId) setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
    } finally {
      setValidatingByRunId((prev) => ({ ...prev, [agentRunId]: false }));
    }
  }

  // Open Pull Request on GitHub
  async function handleCreatePR(agentRunId, issueId) {
    if (!agentRunId) return;

    setCreatingPRByRunId((prev) => ({ ...prev, [agentRunId]: true }));
    setError(null);
    if (issueId) {
      setIssueErrors((prev) => ({ ...prev, [issueId]: null }));
    }

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/fixes/${agentRunId}/pr`,
        { method: "POST" }
      );
      const data = await res.json();

      if (!res.ok) {
        const msg = data.error?.message || "Could not create Pull Request on GitHub";
        setError(msg);
        if (issueId) setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
        return;
      }

      setPrsByRunId((prev) => ({
        ...prev,
        [agentRunId]: data,
      }));
    } catch {
      const msg = "Could not reach backend to create GitHub Pull Request";
      setError(msg);
      if (issueId) setIssueErrors((prev) => ({ ...prev, [issueId]: msg }));
    } finally {
      setCreatingPRByRunId((prev) => ({ ...prev, [agentRunId]: false }));
    }
  }

  // Restart scan handler
  const handleRestartScan = () => {
    setScanId(null);
    setScan(null);
    handleStartScan();
  };

  return (
    <div className="app-container">
      {/* Top Navigation Bar */}
      <Navbar />

      {/* Hero & Ingest Search Form */}
      <RepoInputSection
        url={url}
        setUrl={setUrl}
        handleSubmit={handleSubmit}
        loading={loading}
        error={error}
        setError={setError}
      />

      {/* Ingested Repository Overview Card */}
      {result && (
        <RepoOverviewCard
          result={result}
          handleStartScan={handleStartScan}
          scanId={scanId}
          scanStatus={scan?.scan?.status}
          loadingScan={loadingScan}
        />
      )}

      {/* Scan Dashboard & Active Diagnostic Scanner */}
      {scan && (
        <ScanDashboard
          scan={scan}
          handleRestartScan={handleRestartScan}
        />
      )}

      {/* Interactive Issues Explorer */}
      {scan?.scan?.status === "COMPLETED" && (
        <IssuesExplorer
          issues={scan.issues || []}
          handleExplain={handleExplain}
          explainingIssueId={explainingIssueId}
          handleGenerateFix={handleGenerateFix}
          generatingFixId={generatingFixId}
          fixesByIssue={fixesByIssue}
          issueErrors={issueErrors}
          handleValidate={handleValidate}
          validatingByRunId={validatingByRunId}
          validationsByRunId={validationsByRunId}
          handleCreatePR={handleCreatePR}
          creatingPRByRunId={creatingPRByRunId}
          prsByRunId={prsByRunId}
        />
      )}
    </div>
  );
}

export default App;