# Image Processing Service — Kubernetes Resource Lab

This is a small, production-style image transformation API. It does not inspect Kubernetes requests or print artificial messages about minimum CPU or memory. Resource consumption comes from real image-processing work using Sharp/libvips.

## Why resource usage is low when idle

Like many real services, the API is mostly idle until it receives work. Start a processing job to create CPU and memory activity.

## Build and push

Replace `YOUR_DOCKERHUB_USERNAME` in `k8s/deployment.yaml`.

```bash
docker build -t YOUR_DOCKERHUB_USERNAME/image-processing-lab:v1 .
docker login
docker push YOUR_DOCKERHUB_USERNAME/image-processing-lab:v1
```

## Deploy

```bash
kubectl apply -f k8s/
kubectl get pods -n image-lab -w
```

The Deployment requests 500m CPU and 512Mi memory. Limits are 1 CPU and 768Mi memory.

## Start a real image-processing job

In one terminal:

```bash
kubectl port-forward svc/image-processing 3000:3000 -n image-lab
```

In another terminal:

```bash
curl -X POST "http://localhost:3000/jobs?durationSeconds=120&parallel=4&megapixels=24"
```

The API returns a job ID and status URL. Check runtime stats:

```bash
curl http://localhost:3000/status
```

Check Kubernetes-observed usage:

```bash
kubectl top pod -n image-lab --containers
```

Check job progress by substituting the returned ID:

```bash
curl http://localhost:3000/jobs/JOB_ID
```

## Load tuning

- `durationSeconds`: job duration, 5–600 seconds.
- `parallel`: simultaneous image-processing workers, 1–8.
- `megapixels`: input image size per worker, 1–40 MP.

Suggested starting point:

```bash
curl -X POST "http://localhost:3000/jobs?durationSeconds=120&parallel=4&megapixels=24"
```

If the node is small, begin with `parallel=2&megapixels=12`. Increase gradually while observing metrics.

## Student exercises

1. Run no jobs and observe low idle CPU usage.
2. Start one job and observe CPU/memory.
3. Increase parallel workers and compare usage.
4. Lower CPU limit to `100m`; observe throttling and slower completion, not necessarily a crash.
5. Lower memory limit carefully; observe whether the container is OOMKilled under concurrent image processing.
6. Increase requests beyond node allocatable capacity; observe Pending and FailedScheduling.

## Important

- There is no fixed promise that this service always consumes 300m CPU or 300Mi memory. Real usage depends on job size, concurrency, node CPU, libvips behavior and monitoring intervals.
- CPU requests are scheduling reservations, not consumption targets.
- CPU limits throttle execution.
- Memory limits can cause OOMKilled if actual memory exceeds the cgroup limit.
- Monitor with `kubectl top`, and use a sufficiently sized test node. Do not run aggressive memory tests on a shared or production cluster.
