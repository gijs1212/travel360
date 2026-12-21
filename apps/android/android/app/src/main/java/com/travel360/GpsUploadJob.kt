package com.travel360

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.PersistableBundle
import java.util.concurrent.Executors
import java.util.concurrent.Future

class GpsUploadJob : JobService() {
    private val worker = Executors.newSingleThreadExecutor()
    private var task: Future<*>? = null
    @Volatile private var running: JobParameters? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val uid = params.extras.getString("uid") ?: return false
        if (TrackingService.isRunning) return false
        running = params
        task = worker.submit {
            var result: GpsUploadSync.Result
            var continuing = false
            do {
                result = GpsUploadSync.flush(this, uid, continuing) { running === params && !TrackingService.isRunning }
                continuing = result == GpsUploadSync.Result.MORE
            } while (result == GpsUploadSync.Result.MORE && running === params)
            if (running === params) {
                running = null
                jobFinished(params, result == GpsUploadSync.Result.OFFLINE || result == GpsUploadSync.Result.RETRY || result == GpsUploadSync.Result.WAIT)
            }
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { running = null; task?.cancel(true); return true }
    override fun onDestroy() { running = null; worker.shutdownNow(); super.onDestroy() }

    companion object {
        private const val GPS_JOB = 3604
        fun schedule(context: Context, uid: String) {
            val manager = context.getSystemService(JobScheduler::class.java)
            if (manager.getPendingJob(GPS_JOB)?.extras?.getString("uid") == uid) return
            if (TrackingService.isRunning) return
            if (!TrackStore(context).use { it.hasPending(uid) }) return
            val delay = GpsUploadSync.network(context)?.let { GpsUploadSync.remaining(context, uid, it) } ?: 0L
            manager.schedule(JobInfo.Builder(GPS_JOB, ComponentName(context, GpsUploadJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).setMinimumLatency(delay)
                .setBackoffCriteria(15000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setExtras(PersistableBundle().apply { putString("uid", uid) }).build())
        }
    }
}
