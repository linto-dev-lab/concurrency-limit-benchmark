// server: a local service that answers after a while. run: N workers that repeat one job until the time is up.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"os"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const n = 24

var sink atomic.Int64

// multiply small integer matrices `loops` times
func compute(loops int) {
	var a, b, c [n][n]int32
	for i := range n {
		for j := range n {
			a[i][j], b[i][j] = int32(i*j%7+1), int32((i+j)%5+1)
		}
	}
	for range loops {
		for i := range n {
			for j := range n {
				var s int32
				for k := range n {
					s += a[i][k] * b[k][j]
				}
				c[i][j] = s
			}
		}
		a[0][0] = c[n-1][n-1]&7 + 1
	}
	sink.Add(int64(c[1][1]))
}

func ms(d time.Duration) float64 { return float64(d.Nanoseconds()) / 1e6 }
func num(s string) float64      { f, _ := strconv.ParseFloat(s, 64); return f }
func sleep(f float64)           { time.Sleep(time.Duration(f * 1e6)) }

func server() {
	// /wait?ms=90: nothing is shared, any number of callers can wait together
	http.HandleFunc("/wait", func(w http.ResponseWriter, r *http.Request) { sleep(num(r.URL.Query().Get("ms"))); io.WriteString(w, "ok") })
	// /limited: 80 ms on the way, 40 ms of work with only 2 at a time (50 per second), 80 ms back
	slots := make(chan struct{}, 2)
	http.HandleFunc("/limited", func(w http.ResponseWriter, r *http.Request) {
		sleep(80)
		slots <- struct{}{}
		sleep(40)
		<-slots
		sleep(80)
		io.WriteString(w, "ok")
	})
	fmt.Println(http.ListenAndServe("127.0.0.1:8080", nil))
}

func cpu() float64 {
	var u syscall.Rusage
	syscall.Getrusage(syscall.RUSAGE_SELF, &u)
	return float64(u.Utime.Nano()+u.Stime.Nano()) / 1e6
}

func main() {
	switch os.Args[1] {
	case "server":
		server()
	case "calibrate": // loops that take 10 ms
		loops := 100
		for {
			compute(loops)
			t := time.Now()
			compute(loops)
			if d := ms(time.Since(t)); d > 200 {
				fmt.Println(int(float64(loops) * 10 / d))
				return
			}
			loops *= 2
		}
	case "run": // run kind workers seconds loops
		kind, workers, seconds, loops := os.Args[2], int(num(os.Args[3])), num(os.Args[4]), int(num(os.Args[5]))
		client := &http.Client{Transport: &http.Transport{MaxIdleConns: 2000, MaxIdleConnsPerHost: 2000}}
		get := func(path string) {
			res, err := client.Get("http://127.0.0.1:8080" + path)
			if err != nil {
				panic(err)
			}
			io.Copy(io.Discard, res.Body)
			res.Body.Close()
		}
		job := map[string]func(){
			"cpu-fixed":  func() { get("/wait?ms=90"); compute(loops) },
			"cpu-varied": func() { get(fmt.Sprintf("/wait?ms=%.3f", rand.ExpFloat64()*90)); compute(loops) },
			"partner":    func() { get("/limited") },
		}[kind]
		warm := time.Now().Add(10 * time.Second)
		end := warm.Add(time.Duration(seconds * 1e9))
		var mu sync.Mutex
		var lat []float64
		var wg sync.WaitGroup
		for range workers {
			wg.Go(func() {
				var mine []float64
				for {
					t := time.Now()
					if t.After(end) {
						break
					}
					job()
					if f := time.Now(); f.After(warm) && f.Before(end) {
						mine = append(mine, ms(f.Sub(t)))
					}
				}
				mu.Lock()
				lat = append(lat, mine...)
				mu.Unlock()
			})
		}
		time.Sleep(time.Until(warm))
		c0 := cpu()
		time.Sleep(time.Until(end))
		c1 := cpu()
		wg.Wait()
		sort.Float64s(lat)
		sum, in1s := 0.0, 0
		for _, l := range lat {
			sum += l
			if l <= 1000 {
				in1s++
			}
		}
		q := func(p float64) float64 { return lat[int(p*float64(len(lat)-1))] }
		var u syscall.Rusage
		syscall.Getrusage(syscall.RUSAGE_SELF, &u)
		json.NewEncoder(os.Stdout).Encode(map[string]any{"jobs": len(lat), "perSecond": float64(len(lat)) / seconds, "mean": sum / float64(len(lat)), "p50": q(.5), "p95": q(.95), "p99": q(.99), "within1sPerSecond": float64(in1s) / seconds, "cpuMsPerSecond": (c1 - c0) / seconds, "maxRssKb": u.Maxrss})
	}
}
